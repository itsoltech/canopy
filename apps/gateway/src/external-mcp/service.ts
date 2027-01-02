import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError, type Transport } from "@connectrpc/connect";
import { detachDatabaseScope } from "../database-runner.ts";
import { errorCode, listenError } from "../network/listener.ts";
import type { ServeEntry } from "../network/tailscale/serve.ts";
import { ExternalMcpListener } from "./listener.ts";
import { DEFAULT_MCP_HOST, DEFAULT_MCP_PORT, mcpInterfaces, validateMcpSettings } from "./settings.ts";
import type { ExternalMcpSettings, ExternalMcpStore } from "./store.ts";
import { ExternalMcpTailscale } from "./tailscale.ts";
import type { WebhookService } from "./webhooks/service.ts";

type Options = {
  webhooks: WebhookService;
  ownerId: string;
  host: string;
  store: ExternalMcpStore;
  api: Transport;
  accepting: () => boolean;
  tailscale?: ConstructorParameters<typeof ExternalMcpTailscale>[0];
  pollMs?: number;
};

type ServeStatus = { state: "off" | "starting" | "on" | "stopping" | "error" | "unavailable"; error?: string };

export class ExternalMcpService {
  #settings: ExternalMcpSettings = { enabled: false, origin: "", port: DEFAULT_MCP_PORT, portAutomatic: true };
  #listener: ExternalMcpListener | undefined;
  #error = "";
  #freshPort = true;
  #reselectServe = false;
  #queue: Promise<object | void> = Promise.resolve();
  #timer: ReturnType<typeof setInterval> | undefined;
  #syncing = false;
  #closing = false;
  readonly #tailscale: ExternalMcpTailscale | undefined;
  #serveStatus: ServeStatus = { state: "off" };

  constructor(readonly options: Options) {
    if (options.tailscale) this.#tailscale = new ExternalMcpTailscale(options.tailscale);
  }

  get #managedExposure() {
    return this.#settings.exposure === "tailscale";
  }

  get #listenHost() {
    return this.#managedExposure ? DEFAULT_MCP_HOST : this.#settings.listenHost || this.options.host;
  }

  #serial<A extends object | void>(run: () => Promise<A>): Promise<A> {
    const queued = this.#queue.then(run);
    this.#queue = queued.catch(() => {});

    return queued;
  }

  start() {
    return this.#serial(async () => {
      const { store, ownerId } = this.options;
      const saved = await store.loadSettings(ownerId);

      if (saved) {
        this.#settings = saved;
        this.#freshPort = false;
      }

      if (this.#settings.enabled && !this.#managedExposure) await this.#bind(this.#settings.origin);
      this.options.webhooks.start(this.options.accepting);
      this.#scheduleSync();
      this.#timer = setInterval(() => this.#scheduleSync(), this.options.pollMs ?? 10_000);
      this.#timer.unref?.();
    });
  }

  close() {
    this.#closing = true;
    clearInterval(this.#timer);

    return this.#serial(async () => {
      try {
        await this.options.webhooks.close();
        await this.#removeServe();
      } finally {
        await this.#stopListener();
      }
    });
  }

  async #stopListener() {
    const listener = this.#listener;
    this.#listener = undefined;
    await listener?.close();
  }

  async #save(settings: ExternalMcpSettings) {
    await this.options.store.saveSettings(this.options.ownerId, settings);

    if (!settings.enabled || settings.origin !== this.#settings.origin) this.options.webhooks.pauseMcp();
    this.#settings = settings;
  }

  #bindPort(host: string, origin: string, port: number) {
    const managed = this.#managedExposure;

    return new ExternalMcpListener({
      ...this.options,
      host,
      settings: { ...this.#settings, origin, port },
      accepting: () => !this.#closing && this.options.accepting() && (!managed || this.#serveStatus.state === "on"),
    });
  }

  async #bind(origin: string) {
    const host = this.#listenHost;
    const { port, portAutomatic } = this.#settings;

    if (!this.#managedExposure && host !== this.options.host && !mcpInterfaces().some((entry) => entry.host === host)) {
      await this.#stopListener();
      this.#error = "The selected interface is unavailable. Reconnect it or choose another address.";

      return;
    }

    if (this.#listener?.options.host === host && this.#listener.options.settings.origin === origin) return;
    await this.#stopListener();
    const requestedPort = portAutomatic && this.#freshPort ? 0 : port;
    let listener: ExternalMcpListener;

    try {
      listener = this.#bindPort(host, origin, requestedPort);
    } catch (error) {
      const code = errorCode(error instanceof Error ? error : undefined);

      if (!portAutomatic || requestedPort === 0 || code !== "EADDRINUSE") {
        this.#error = listenError(code, requestedPort);

        return;
      }

      try {
        listener = this.#bindPort(host, origin, 0);
      } catch {
        this.#error = "Canopy couldn't find a free port.";

        return;
      }
    }

    try {
      if (listener.port !== port) await this.#save({ ...this.#settings, port: listener.port });
    } catch (error) {
      await listener.close();
      throw error;
    }

    this.#freshPort = false;
    this.#listener = listener;
    this.#error = "";
  }

  #scheduleSync() {
    if (this.#closing || this.#syncing || (!this.#settings.enabled && !this.#settings.serve)) return;
    this.#syncing = true;
    void detachDatabaseScope(() =>
      this.#serial(() => this.#sync())
        .catch(() => {
          if (this.#managedExposure) this.#serveStatus = { state: "error", error: "Could not update Tailscale Serve." };
          else this.#error = "Could not update the MCP listener.";
        })
        .finally(() => (this.#syncing = false)),
    );
  }

  async #sync() {
    if (this.#closing) return;

    if (this.#managedExposure && this.#settings.enabled) {
      await this.#syncServe();

      return;
    }

    await this.#removeServe();

    if (this.#settings.enabled) await this.#bind(this.#settings.origin);
  }

  #saveServe = (serve: ServeEntry | null) => this.#save({ ...this.#settings, serve });

  async #removeServe() {
    const owned = this.#settings.serve;

    if (owned && this.#tailscale) this.#serveStatus = await this.#tailscale.disable(owned, this.#saveServe);
    else this.#serveStatus = { state: "off" };
  }

  async #syncServe() {
    const tailscale = this.#tailscale;

    if (!tailscale) {
      this.#serveStatus = { state: "unavailable", error: "Connect this gateway to Tailscale." };

      return;
    }

    const { tailscaleOrigin, tailscalePort, serve } = this.#settings;

    const plan = await tailscale.plan({
      port: tailscalePort || null,
      origin: this.#reselectServe ? "" : (tailscaleOrigin ?? ""),
      owned: serve ?? null,
      forceNewPort: this.#reselectServe,
    });

    if (plan.state !== "starting") {
      this.#serveStatus = plan;

      return;
    }

    if (this.#settings.origin !== plan.origin || !this.#listener) this.#serveStatus = { state: "starting" };
    await this.#bind(plan.origin);

    if (!this.#listener) {
      this.#serveStatus = { state: "error", error: this.#error };

      return;
    }

    const status = await tailscale.apply(plan, this.#listener.port, this.#settings.serve ?? null, this.#saveServe);

    if (status.state === "on") {
      if (this.#settings.origin !== plan.origin || tailscaleOrigin !== plan.origin)
        await this.#save({ ...this.#settings, origin: plan.origin, tailscaleOrigin: plan.origin });
      this.#reselectServe = false;
    }

    this.#serveStatus = status;
  }

  async status() {
    const { ownerId, store } = this.options;
    const { enabled, origin, port, listenHost, portAutomatic } = this.#settings;
    const { proxyOrigin, tailscaleOrigin, tailscalePort } = this.#settings;
    const managed = this.#managedExposure;
    const visibleOrigin = managed ? (tailscaleOrigin ?? "") : origin;
    const availability = this.#tailscale?.unavailable() ?? { text: "Connect this gateway to Tailscale." };
    const serveUrl = tailscaleOrigin ? new URL(tailscaleOrigin) : undefined;
    const scope = { ownerId, issuer: origin, now: Date.now() };

    const result: MessageInitShape<typeof ui.ExternalMcpStatusSchema> = {
      supported: true,
      enabled,
      listening: !!this.#listener,
      origin,
      listenHost: this.#listenHost,
      port,
      endpointUrl: visibleOrigin ? `${visibleOrigin}/mcp` : "",
      error: this.#error,
      exposure: managed ? "tailscale" : "proxy",
      listenHostPreference: listenHost ?? "",
      listenInterfaces: mcpInterfaces(),
      portAutomatic: !!portAutomatic,
      proxyOrigin: proxyOrigin ?? (managed ? "" : origin),
      tailscalePort: tailscalePort ?? 0,
      defaultListenHost: this.options.host,
      tailscale: {
        enabled: managed && enabled,
        state: this.#serveStatus.state,
        error: this.#serveStatus.error ?? "",
        port: tailscalePort || (serveUrl ? Number(serveUrl.port || 443) : 0),
        portAutomatic: !tailscalePort,
        url: tailscaleOrigin ?? "",
        unavailable: availability.text,
        adminUrl: availability.adminUrl ?? "",
      },
    };

    if (origin) {
      const [pending, grants] = await Promise.all([
        enabled ? store.listPendingAuthorizations(scope) : [],
        store.listGrants(scope),
      ]);

      result.pending = pending.map((request) => ({
        id: request.authorizationId,
        clientId: request.clientId,
        clientName: request.clientName ?? "",
        redirectUri: request.redirectUri,
        expiresAtEpochMs: BigInt(request.expiresAt),
      }));
      result.applications = grants.map((grant) => ({
        id: grant.grantId,
        clientId: grant.clientId,
        clientName: grant.clientName ?? "",
        redirectUri: grant.redirectUri,
        createdAtEpochMs: BigInt(grant.createdAt),
        expiresAtEpochMs: BigInt(grant.expiresAt),
      }));
    }

    return create(ui.ExternalMcpStatusSchema, result);
  }

  update(input: ui.UpdateExternalMcpRequest) {
    return this.#serial(async () => {
      if (this.#closing) throw new ConnectError("The gateway is shutting down.", Code.Unavailable);
      const previous = this.#settings;
      const settings = validateMcpSettings(input, previous);

      const changed =
        previous.origin !== settings.origin ||
        previous.port !== settings.port ||
        previous.enabled !== settings.enabled ||
        previous.exposure !== settings.exposure ||
        previous.listenHost !== settings.listenHost ||
        previous.portAutomatic !== settings.portAutomatic ||
        previous.tailscalePort !== settings.tailscalePort;

      if (changed) {
        await this.#save(settings);
        this.#freshPort = !!settings.portAutomatic && (!previous.portAutomatic || this.#freshPort);
        await this.#stopListener();
        this.#error = "";
      }

      if (settings.enabled && !this.#managedExposure) await this.#bind(settings.origin);
      else if (settings.enabled) {
        if (previous.exposure !== settings.exposure || previous.tailscalePort !== settings.tailscalePort)
          this.#reselectServe = true;

        if (!this.#listener) this.#serveStatus = { state: "starting" };
      }

      if (!settings.enabled || !this.#managedExposure)
        this.#serveStatus = { state: settings.serve ? "stopping" : "off" };

      this.#scheduleSync();

      return this.status();
    });
  }

  manage({ action, id }: ui.ManageExternalMcpAuthorizationRequest) {
    return this.#serial(async () => {
      const { ownerId, store } = this.options;
      const { origin: issuer, enabled } = this.#settings;
      const scope = { ownerId, issuer, now: Date.now() };

      if (!/^[A-Za-z0-9_-]{1,128}$/.test(id))
        throw new ConnectError("Invalid MCP authorization ID.", Code.InvalidArgument);

      if (action === "revoke") {
        await store.revokeGrant({ ...scope, grantId: id });
        this.#listener?.revoke(id);
        this.options.webhooks.revoke(id);
      } else if (action === "reject") {
        await store.rejectAuthorization({ ...scope, authorizationId: id });
      } else if (action === "approve") {
        if (!enabled || !this.#listener || (this.#managedExposure && this.#serveStatus.state !== "on"))
          throw new ConnectError("Turn on the MCP server to approve requests.", Code.FailedPrecondition);

        if (!(await store.approveAuthorization({ ...scope, authorizationId: id })))
          throw new ConnectError("This authorization request has expired or was already handled.", Code.NotFound);
      } else throw new ConnectError("Unknown MCP authorization action.", Code.InvalidArgument);

      return this.status();
    });
  }
}
