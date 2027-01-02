import { serve, type Server as HttpServer } from "bun";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Transport } from "@connectrpc/connect";
import { CANOPY_VERSION } from "@canopy/domain/release/version";
import {
  createOAuthRoutes,
  MCP_REGISTER_PATH,
  MCP_REVOKE_PATH,
  MCP_TOKEN_PATH,
  mcpProtectedResourceMetadataUrl,
} from "./oauth.ts";
import { MCP_CONTROL_SCOPE } from "./oauth-http.ts";
import type { ExternalMcpSettings, ExternalMcpStore } from "./store.ts";
import { attachCanopyTools } from "./tools.ts";
import type { WebhookService } from "./webhooks/service.ts";

const MINUTE = 60_000;

type Options = {
  webhooks: WebhookService;
  ownerId: string;
  host: string;
  settings: ExternalMcpSettings;
  store: ExternalMcpStore;
  api: Transport;
  accepting: () => boolean;
};

class RequestBudget {
  #window = 0;
  #requests = 0;
  #running = 0;

  constructor(
    readonly perMinute: number,
    readonly concurrent: number,
  ) {}

  admit() {
    const now = Math.floor(Date.now() / MINUTE);

    if (now !== this.#window) {
      this.#window = now;
      this.#requests = 0;
    }

    if (this.#running >= this.concurrent || this.#requests >= this.perMinute) return;
    this.#requests++;
    this.#running++;

    return () => this.#running--;
  }
}

async function handleMcpRequest(
  transport: WebStandardStreamableHTTPServerTransport,
  request: Request,
  signal: AbortSignal,
) {
  const interrupted = () => new Response("The MCP request was interrupted.", { status: 504 });

  if (signal.aborted) return interrupted();
  const { promise, resolve } = Promise.withResolvers<Response>();
  const abort = () => resolve(interrupted());
  signal.addEventListener("abort", abort, { once: true });

  try {
    return await Promise.race([promise, transport.handleRequest(request)]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Separate HTTP listener. The ingress keeps the configured Host and terminates HTTPS. */
export class ExternalMcpListener {
  readonly #active = new Map<AbortController, string>();
  readonly #http: HttpServer<undefined>;
  readonly #running = new Set<Promise<Response>>();
  readonly #registrationBudget = new RequestBudget(24, 4);
  readonly #tokenBudget = new RequestBudget(300, 16);
  readonly #oauthBudget = new RequestBudget(300, 16);
  readonly #mcpBudget = new RequestBudget(1200, 24);
  readonly #authority: string;
  readonly #oauth: ReturnType<typeof createOAuthRoutes>;
  #closing = false;

  constructor(readonly options: Options) {
    const { host, settings, store, ownerId } = options;
    this.#authority = new URL(settings.origin).host;
    this.#oauth = createOAuthRoutes(store, settings.origin, ownerId);
    this.#http = serve({
      hostname: host,
      port: settings.port,
      maxRequestBodySize: 1024 * 1024,
      idleTimeout: 75,
      fetch: (request) => {
        const response = this.#handle(request)
          .catch(() => this.#text("The MCP server could not complete the request.", 503))
          .finally(() => this.#running.delete(response));

        this.#running.add(response);

        return response;
      },
    });
  }

  revoke(grantId: string) {
    for (const [controller, activeGrant] of this.#active) if (grantId === activeGrant) controller.abort();
  }

  get port() {
    return this.#http.port ?? this.options.settings.port;
  }

  async close() {
    this.#closing = true;

    for (const controller of this.#active.keys()) controller.abort();
    await this.#http.stop(true);
    await Promise.allSettled(this.#running);
  }

  #text(message: string, status: number, headers?: Record<string, string>) {
    return new Response(message, { status, headers: { "cache-control": "no-store", ...headers } });
  }

  #budget(path: string) {
    if (path === "/mcp") return this.#mcpBudget;

    if (path === MCP_REGISTER_PATH) return this.#registrationBudget;

    if (path === MCP_TOKEN_PATH || path === MCP_REVOKE_PATH) return this.#tokenBudget;

    return this.#oauthBudget;
  }

  async #handle(request: Request) {
    const { origin } = this.options.settings;
    const authority = request.headers.get("host")?.toLowerCase();

    if (authority !== this.#authority) return this.#text("Invalid Host.", 421);

    if (request.headers.has("tailscale-funnel-request"))
      return this.#text("Public Tailscale access is unavailable.", 403);
    const browserOrigin = request.headers.get("origin");

    if (browserOrigin !== null && browserOrigin !== origin) return this.#text("Invalid Origin.", 403);

    if (this.#closing || !this.options.accepting()) return this.#text("The MCP server is unavailable.", 503);

    const path = new URL(request.url).pathname;
    const release = this.#budget(path).admit();

    if (!release) return this.#text("Too many requests.", 429, { "retry-after": "5" });

    try {
      if (path === "/mcp") return await this.#handleMcp(request);

      const response = await this.#oauth(request);

      if (path === MCP_REVOKE_PATH || (path === MCP_TOKEN_PATH && !response?.ok))
        await this.options.webhooks.recheckGrants();

      return response ?? this.#text("Not found.", 404);
    } finally {
      release();
    }
  }

  #unauthorized(invalid: boolean) {
    const metadata = mcpProtectedResourceMetadataUrl(this.options.settings.origin);
    const challenge = `Bearer resource_metadata="${metadata}", scope="${MCP_CONTROL_SCOPE}"`;

    return this.#text("An MCP access token is required.", 401, {
      "www-authenticate": invalid ? `${challenge}, error="invalid_token"` : challenge,
    });
  }

  async #handleMcp(request: Request) {
    const authorization = request.headers.get("authorization");
    const accessToken = /^Bearer ([A-Za-z0-9._~-]{1,256})$/i.exec(authorization ?? "")?.[1];

    if (!accessToken) return this.#unauthorized(authorization !== null);
    const { ownerId, settings, store, api } = this.options;
    const issuer = settings.origin;

    const verify = () =>
      store.verifyAccessToken({ ownerId, issuer, accessToken, resource: `${issuer}/mcp`, now: Date.now() });

    const grant = await verify();

    if (grant?.scope !== MCP_CONTROL_SCOPE) return this.#unauthorized(true);
    const controller = new AbortController();
    this.#active.set(controller, grant.grantId);
    const signal = AbortSignal.any([request.signal, controller.signal, AbortSignal.timeout(MINUTE)]);
    const server = new Server({ name: "Canopy", version: CANOPY_VERSION });

    try {
      // Repeat after tracking this request so an owner revoke during admission can't be missed.
      if (this.#closing || signal.aborted || !(await verify())) return this.#unauthorized(true);
      attachCanopyTools(server, api, signal, { service: this.options.webhooks, issuer, grantId: grant.grantId });

      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: true,
        maxRequestBodySize: 1024 * 1024,
      });

      await server.connect(transport);
      const response = await handleMcpRequest(transport, request, signal);

      if (controller.signal.aborted || !(await verify())) return this.#unauthorized(true);
      response.headers.set("cache-control", "no-store");

      return response;
    } finally {
      this.#active.delete(controller);
      await server.close();
    }
  }
}
