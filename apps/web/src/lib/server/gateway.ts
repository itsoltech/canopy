import { Code, ConnectError, createClient, type Client, type Transport } from "@connectrpc/connect";
import { createGrpcClientTransport } from "@canopy/transport";
import { error, fail, isActionFailure, isHttpError, type ActionFailure } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { GATEWAY_SERVICE_TOKEN, GATEWAY_URL } from "$app/env/private";
import { desktopGateway, type GatewayCompatibility } from "./desktop-gateway.ts";
import { desktopWebOrigin } from "./desktop-origin.ts";
import { gatewayFailure } from "./gateway-errors.ts";
import { logGatewayFailures } from "./gateway-logging.ts";
import { isolatedGatewayTransport } from "./gateway-transport.ts";
import { gatewayDeadlines } from "./gateway-deadlines.ts";
import { startBffDiagnostics } from "./diagnostics.ts";
import { startBffLogs } from "./log-source.ts";
import { CANOPY_VERSION } from "@canopy/domain/release/version";
import { WEB_VERSION_HEADER } from "@canopy/domain/release/web-version";
import { compareVersions } from "@canopy/updater/release";
import { bffTarget, onBffTargetChange, type BffTarget } from "@canopy/domain/bff-target";
import { uiDomainClients, uiServiceFallback, type UiDomainClients } from "@canopy/client-state/ui-services";
import { gatewayPreferencesScope } from "./client-preferences.ts";

interface Connection {
  generation: number;
  target: BffTarget | undefined;
  url: string;
  token: string;
  desktop: ReturnType<typeof desktopGateway> | undefined;
  clients?: GatewayClients;
}

/** GatewayService and the domain UI services over one transport: the same pools, deadlines and logging. */
interface GatewayClients {
  api: Client<typeof ui.GatewayService>;
  domains: UiDomainClients;
}

let connection: Connection | undefined;
const targetListeners = new Set<() => void>();

onBffTargetChange(() => {
  for (const listener of targetListeners) listener();
});

/** Process-local read models must release streams and private state before a target can change. */
export function onGatewayTargetChange(listener: () => void) {
  targetListeners.add(listener);

  return () => targetListeners.delete(listener);
}

/**
 * The gateway this BFF talks to. A server BFF reads its environment once; the desktop controller, which hosts the
 * bundled web in its own process, sets the target (bff-target.ts) and changes it on a mode or computer switch.
 */
function current(): Connection {
  const hosted = bffTarget();
  const generation = hosted?.generation ?? 0;

  if (connection?.generation === generation) return connection;

  for (const listener of targetListeners) listener();
  const target = hosted?.target;
  const remote = target?.mode === "remote" ? target.desktopClient : undefined;
  const desktopToken = target ? remote?.token : process.env["CANOPY_DESKTOP_CLIENT_TOKEN"];
  const desktopRoutes = target ? (remote?.routes ?? "") : (process.env["CANOPY_DESKTOP_GATEWAY_ROUTES"] ?? "");

  connection = {
    generation,
    target,
    url: target?.mode === "offline" ? "" : (target?.gatewayUrl ?? GATEWAY_URL),
    token: target ? (target.mode === "local" ? target.serviceToken : "") : (GATEWAY_SERVICE_TOKEN ?? ""),
    desktop: desktopToken ? desktopGateway(desktopRoutes, desktopToken) : undefined,
  };

  return connection;
}

/** A non-secret namespace; backend addresses stay inside the BFF. */
export function clientPreferencesScope(): string {
  const { desktop, url, target } = current();

  if (target?.mode === "offline") return "";

  return gatewayPreferencesScope(
    url,
    desktop ? { fingerprint: desktop.preferencesIdentity } : bffTarget() ? "local" : undefined,
  );
}

export async function gatewayCompatibility(): Promise<GatewayCompatibility> {
  const { desktop } = current();

  if (desktop) return desktop.compatibility(true);

  try {
    const info = await gateway().getClientCapabilities({});

    return {
      state: "ready",
      webLag: webLag(info.gatewayVersion),
      message: "",
      methods: info.methods,
      gatewayVersion: info.gatewayVersion,
      gatewayRole: info.gatewayRole,
      ...(info.serverSqliteMigration && { serverSqliteMigration: info.serverSqliteMigration }),
      linkedComputers: info.linkedComputers,
      offerOnboarding: info.offerOnboarding,
      archiveWorkerFilter: info.archiveWorkerFilter,
      botMascotReferenceImage: info.botMascotReferenceImage,
      independentBotGroups: info.independentBotGroups,
      moduleListContractVersion: info.moduleListContractVersion,
      pushRelaySettings: info.pushRelaySettings || info.localPushRelaySettings,
    };
  } catch (cause) {
    // Older standalone gateways predate both the handshake and the migration notice.
    const legacy = cause instanceof ConnectError && cause.code === Code.Unimplemented;

    return {
      state: legacy ? "ready" : "unavailable",
      legacyCapabilities: legacy,
      message: gatewayFailure(cause).message,
      methods: [],
      gatewayVersion: "",
      gatewayRole: "",
      linkedComputers: false,
      offerOnboarding: false,
    };
  }
}

export async function moduleListGatewayVersion(method: string, signal: AbortSignal) {
  const { desktop } = current();
  signal.throwIfAborted();

  if (desktop) {
    const info = await desktop.compatibility(true);
    signal.throwIfAborted();

    if (info.state === "unavailable") throw new ConnectError(info.message, Code.Unavailable);

    if (info.state === "pairing") throw new ConnectError(info.message, Code.Unauthenticated);

    return info.state === "ready" && info.methods.includes(method) ? (info.moduleListContractVersion ?? 1) : 1;
  }

  try {
    const info = await gateway().getClientCapabilities({}, { signal });

    return info.methods.includes(method) ? info.moduleListContractVersion : 1;
  } catch (cause) {
    if (ConnectError.from(cause).code === Code.Unimplemented) return 1;
    throw cause;
  }
}

/**
 * This web app against its gateway (server BFFs only; the desktop pairs its own versions): "older", "newer" or "".
 * A web run from source (0.0.0-dev) or an unparsable version never warns.
 */
function webLag(gatewayVersion: string): "older" | "newer" | "" {
  if (desktopWebOrigin() || !gatewayVersion || [CANOPY_VERSION, gatewayVersion].includes("0.0.0-dev")) return "";

  try {
    const order = compareVersions(CANOPY_VERSION, gatewayVersion);

    return order < 0 ? "older" : order > 0 ? "newer" : "";
  } catch {
    return "";
  }
}

/**
 * gRPC client of the gateway, used only on the SvelteKit server (BFF). The browser never sees the
 * gateway address or the service token (docs/ui-api.md).
 */
export function requireServiceToken(): string {
  const { desktop, target, token } = current();

  if (desktop || target?.mode === "offline") return "";

  if (!token) throw new Error("GATEWAY_SERVICE_TOKEN is not set (the gateway's CANOPY_UI_SERVICE_TOKEN)");

  return token;
}

function offline(): Promise<never> {
  return Promise.reject(new ConnectError("The desktop gateway is offline", Code.Unavailable));
}

function gatewayTransport(connection: Connection, token: string): Transport {
  if (connection.target?.mode === "offline") return { unary: offline, stream: offline };

  if (connection.desktop) return connection.desktop.transport;
  const local = connection.target?.mode === "local" ? connection.target : undefined;

  return isolatedGatewayTransport((interceptors) =>
    createGrpcClientTransport({
      baseUrl: connection.url,
      ...(local && { ca: local.certificate, fingerprint: local.fingerprint }),
      defaultTimeoutMs: 3000,
      connectTimeoutMs: 3000,
      pingIntervalMs: 10_000,
      pingTimeoutMs: 3000,
      interceptors: [
        ...interceptors,
        (next) => (request) => {
          request.header.set("authorization", `Bearer ${token}`);
          request.header.set(WEB_VERSION_HEADER, CANOPY_VERSION);

          return next(request);
        },
      ],
    }),
  );
}

/** One transport per connection generation; an older remote gateway gets domain calls as GatewayService calls. */
function connected(): GatewayClients {
  const token = requireServiceToken();
  const target = current();

  if (target.clients) return target.clients;
  const transport = gatewayDeadlines(logGatewayFailures(uiServiceFallback(gatewayTransport(target, token))));
  const clients = { api: createClient(ui.GatewayService, transport), domains: uiDomainClients(transport) };

  target.clients = clients;
  startBffDiagnostics(gateway);
  startBffLogs(clients.api);

  return clients;
}

export function gateway(): Client<typeof ui.GatewayService> {
  return connected().api;
}

/** Typed clients of the domain UI services (docs/ui-api.md, "Usługi domenowe"). */
export function gatewayDomains(): UiDomainClients {
  return connected().domains;
}

/** Maps gateway errors to HTTP errors; only sanitised messages reach the response and log. */
export function failWith(cause: unknown): never {
  const failure = gatewayFailure(cause);

  error(failure.status, { message: failure.message, ...("scope" in failure && { scope: failure.scope }) });
}

export async function call<A>(run: (api: Client<typeof ui.GatewayService>) => Promise<A>): Promise<A> {
  try {
    return await run(gateway());
  } catch (cause) {
    failWith(cause);
  }
}

/** `call` for the domain UI services: the same transport and error mapping. */
export async function callDomains<A>(run: (domains: UiDomainClients) => Promise<A>): Promise<A> {
  try {
    return await run(gatewayDomains());
  } catch (cause) {
    failWith(cause);
  }
}

/**
 * Like `call`, for form actions: a rejected request (4xx) becomes `fail(status, { action, error })`, so the
 * form shows the reason next to its fields. Gateway outages still raise the error page.
 */
export async function attempt<A>(
  action: string,
  run: (api: Client<typeof ui.GatewayService>) => Promise<A>,
): Promise<A | FormFailure> {
  try {
    return await call(run);
  } catch (cause) {
    if (isHttpError(cause) && cause.status < 500) return fail(cause.status, { action, error: cause.body.message });
    throw cause;
  }
}

export type FormFailure = ActionFailure<{ action: string; error: string }>;

export const failed = <A>(result: A | FormFailure): result is FormFailure => isActionFailure(result);
