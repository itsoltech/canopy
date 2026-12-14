import { detachDatabaseScope } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { mobileRoutesFromNetwork } from "@canopy/domain/mobile-routes";
import type { Socket } from "node:net";
import type { TLSSocket } from "node:tls";
import type { ComputerStore } from "../computers/store.ts";
import { containerBridged, detectAddresses, hostnameEntry, type DetectedAddress } from "./addresses.ts";
import { acceptsNetwork, allowsAllNetworks, connectionDestinations, selectedNetworks } from "./allowed-networks.ts";
import { publishedAddresses } from "./published-addresses.ts";
import {
  errorCode,
  listenError,
  openEverywhere,
  openListener,
  type Handler,
  type Listener,
  type SystemCode,
} from "./listener.ts";
import { defaultNetworkSettings, loadSettings, saveSettings, type NetworkSettings } from "./settings.ts";
import { localNetworkBlocked, LOCAL_NETWORK_HELP } from "./local-network.ts";
import { requireDesktopRole, type GatewayRole } from "../role.ts";
import type { Tailscale } from "./tailscale/tailscale.ts";
import { preferTailnet, tailscaleMessage } from "./tailscale/addresses.ts";
import { TailscaleHttps } from "./tailscale/https.ts";

export type NetworkOptions = {
  role?: GatewayRole;
  store: ComputerStore;
  /** The server's environment fixes the port (a published container port). */
  port?: number;
  /** Tests: listen on this one address and offer only it. */
  host?: string;
  /** Tests: this computer's interface addresses. */
  detect?: () => DetectedAddress[];
  pollMs?: number;
  /** This host's Tailscale (docs/tailscale.md): its MagicDNS name and tailnet address go first. */
  tailscale?: Tailscale;
  /** The web BFF's origin, for HTTPS over Tailscale (CANOPY_WEB_ORIGIN). */
  webOrigin?: string;
  log?: (message: string) => void;
};

type Service = "link" | "device";

// Ports a computer picks for itself: below every system's ephemeral range, above the well-known ones.
const randomPort = () => 20_000 + Math.floor(Math.random() * 12_000);

// Give the update response and advertised routes a chance to reach clients on an excluded network.
const ROUTE_FLUSH_MS = 500;

/** Settings and route announcements for the pinned TLS listener (docs/network-access.md). */
export class NetworkAccess {
  #settings = defaultNetworkSettings();
  #identity: { certificate: string; privateKey: string; fingerprint: string } | undefined;
  #listener: Listener | undefined;
  readonly #retiring = new Set<Listener>();
  #error = "";
  #detected: DetectedAddress[] = [];
  #destinations = connectionDestinations({});
  #published = "";
  #timer: ReturnType<typeof setInterval> | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #blockedAt = 0;
  #unsubscribe: (() => void) | undefined;
  readonly #https: TailscaleHttps | undefined;
  readonly #services = new Map<Service, Handler>();
  readonly #changes = new Set<() => void>();

  constructor(readonly options: NetworkOptions) {
    this.#https =
      options.tailscale &&
      new TailscaleHttps({
        tailscale: options.tailscale,
        store: options.store,
        role: options.role ?? "server",
        webOrigin: options.webOrigin,
        log: options.log,
      });
  }

  get role() {
    return this.options.role ?? "server";
  }

  /** The link service answers computers that present a certificate; the device services everything else. */
  mount(service: Service, handler: Handler | undefined) {
    if (service === "link" && handler) requireDesktopRole(this.role);

    if (handler) this.#services.set(service, handler);
    else this.#services.delete(service);
  }

  start() {
    return this.#serial(async () => {
      this.#identity = await this.options.store.identity();
      this.#settings = await loadSettings(this.options.store);
      this.#detect();
      await this.#apply();
      this.#timer = setInterval(() => void detachDatabaseScope(() => this.refresh()), this.options.pollMs ?? 10_000);
      this.#timer.unref?.();
      this.#unsubscribe = this.options.tailscale?.onChange(() => {
        void detachDatabaseScope(() => this.refresh());
        void detachDatabaseScope(() => this.#https?.sync());
      });
      // Serve commands can be slow: the gateway doesn't wait; the next change waits in line behind them.
      void detachDatabaseScope(() => this.#https?.start());
    });
  }

  get listening() {
    return Boolean(this.#listener);
  }

  get port() {
    return this.#listener?.port;
  }

  /** The bound address: "::" or "0.0.0.0" for every interface (tests bind one). */
  get host() {
    return this.#listener?.host;
  }

  get unrestricted() {
    return allowsAllNetworks(this.#settings.allowedNetworks);
  }

  get allowsLan() {
    return this.#settings.allowedNetworks.includes("lan");
  }

  allowsLanAddress(localAddress: string, remoteAddress = localAddress) {
    return (
      this.allowsLan &&
      acceptsNetwork(this.#settings.allowedNetworks, this.#destinations, {
        localAddress,
        remoteAddress,
      })
    );
  }

  get fingerprint() {
    return this.#identity?.fingerprint ?? "";
  }

  /** Where phones and linked computers can reach this computer now, best first. Empty while off. */
  addresses(): ui.NetworkAddress[] {
    const port = this.#listener?.port;

    if (!port) return [];
    const restricted = !this.unrestricted;

    const detected = preferTailnet(
      this.options.host && !this.options.detect
        ? [{ host: this.options.host, kind: "lan" as const, interfaceName: "" }]
        : this.#detected,
      this.options.tailscale?.snapshot,
      restricted
        ? (host) => acceptsNetwork(["tailscale"], this.#destinations, { localAddress: host, remoteAddress: host })
        : undefined,
    );

    return publishedAddresses(port, this.#settings, detected, this.#destinations);
  }

  /** The tailnet origin of the listener (MagicDNS name, else tailnet IPv4); empty while either is off. */
  tailscaleOrigin() {
    return this.addresses().find((a) => a.kind === "tailscale")?.origin ?? "";
  }

  origins() {
    return [...new Set(this.addresses().map((a) => a.origin))];
  }

  status() {
    const addresses = this.addresses();

    return create(ui.NetworkAccessSchema, {
      enabled: this.#settings.enabled,
      state: this.#listener ? "on" : this.#settings.enabled && this.#error ? "error" : "off",
      error: this.#settings.enabled ? this.#error : "",
      port: this.#listener?.port ?? this.options.port ?? this.#settings.port ?? 0,
      portFixed: this.options.port !== undefined,
      addresses,
      hostnames: this.#settings.hostnames,
      allowedNetworks: this.#settings.allowedNetworks,
      fingerprint: this.fingerprint,
      note: this.#note(addresses),
      tailscale: tailscaleMessage(this.options.tailscale?.snapshot, this.#https?.message()),
    });
  }

  onChange(listener: () => void) {
    this.#changes.add(listener);

    return () => void this.#changes.delete(listener);
  }

  update(request: ui.UpdateNetworkAccessRequest) {
    return this.#serial(async () => {
      if (request.action === "set_enabled") {
        await this.#save({ ...this.#settings, enabled: request.enabled });
        await this.#apply();
      } else if (request.action === "set_allowed_networks") {
        await this.#save({ ...this.#settings, allowedNetworks: selectedNetworks(request.allowedNetworks) });
        this.#publish();
        this.#enforceAccess(ROUTE_FLUSH_MS);
      } else if (request.action === "set_port" || request.action === "choose_port") {
        await this.#changePort(request.action === "set_port" ? request.port : undefined);
      } else if (request.action === "set_hostnames") {
        const hostnames = [...new Set(request.hostnames.filter((h) => h.trim()).map(hostnameEntry))];

        if (hostnames.length > 8) throw new ConnectError("Add at most 8 hostnames", Code.InvalidArgument);
        await this.#save({ ...this.#settings, hostnames });
        this.#publish();
      } else if (request.action === "refresh_tailscale") {
        await this.options.tailscale?.refresh();
        await this.#https?.sync();
        this.#detect();
        this.#publish();
      } else if (request.action === "set_tailscale_https") {
        await this.#tailscaleHttps().setEnabled(request.enabled);
      } else if (request.action === "set_tailscale_https_port") {
        await this.#tailscaleHttps().setPort(request.port);
      } else throw new ConnectError("Unknown network access operation", Code.InvalidArgument);

      return this.status();
    });
  }

  /** A connection to another device failed: on macOS this may be the local network permission. */
  unreachable(host: string, code: SystemCode) {
    if (localNetworkBlocked(host, code, this.#detected)) this.#blockedAt = Date.now();

    return this.#blockedAt > Date.now() - 600_000 ? LOCAL_NETWORK_HELP : "";
  }

  reached() {
    this.#blockedAt = 0;
  }

  /** Re-detects this computer's addresses (a new Wi-Fi, a VPN went up) and tells listeners. */
  refresh() {
    return this.#serial(async () => {
      this.#detect();

      if (this.#settings.enabled && !this.#listener) await this.#apply();
      this.#publish();
    });
  }

  close() {
    clearInterval(this.#timer);
    this.#unsubscribe?.();

    return this.#serial(async () => {
      await this.#listener?.close();
      await Promise.all([...this.#retiring].map((listener) => listener.close()));
      await this.#https?.close();
      this.#listener = undefined;
    });
  }

  #tailscaleHttps() {
    if (!this.#https) throw new ConnectError("Tailscale isn't available on this gateway.", Code.FailedPrecondition);

    return this.#https;
  }

  #detect() {
    this.#detected = this.options.detect?.() ?? (this.options.host ? [] : detectAddresses());
    const tailnet = this.options.tailscale?.snapshot;

    this.#destinations = connectionDestinations(
      undefined,
      tailnet?.state === "connected" ? [...tailnet.ipv4, ...tailnet.ipv6] : [],
    );
    this.#enforceAccess();
  }

  #enforceAccess(graceMs?: number) {
    this.#listener?.enforceAccess(graceMs);

    for (const listener of this.#retiring) listener.enforceAccess(graceMs);
  }

  #note(addresses: ui.NetworkAddress[]) {
    if (this.#blockedAt > Date.now() - 600_000) return LOCAL_NETWORK_HELP;

    if (!this.#listener) return "";

    if (addresses.length) return "";

    if (
      !this.options.host &&
      !this.options.detect &&
      this.#settings.allowedNetworks.includes("public") &&
      containerBridged() &&
      !this.#settings.hostnames.length
    )
      return "Canopy runs in a container and can't see this server's addresses. Add the server's hostname or IP address.";

    return allowsAllNetworks(this.#settings.allowedNetworks)
      ? "This computer isn't connected to a network right now."
      : "No addresses are available on the allowed networks.";
  }

  /** Opens or closes the listener to match the switch. A failure is kept as the visible error. */
  async #apply() {
    if (!this.#settings.enabled) {
      await this.#listener?.close();
      await Promise.all([...this.#retiring].map((listener) => listener.close()));
      this.#listener = undefined;
      this.#error = "";
    } else if (!this.#listener) {
      const fixed = this.options.port ?? this.#settings.port ?? undefined;

      try {
        const listener = await this.#open(fixed);

        try {
          if (fixed === undefined) await this.#save({ ...this.#settings, port: listener.port });
        } catch (error) {
          await listener.close();
          throw error;
        }

        this.#listener = listener;
        this.#error = "";
      } catch (error) {
        this.#error = listenError(error instanceof Error ? errorCode(error) : "", fixed ?? 0);
        this.options.log?.(`network access: ${this.#error}`);
      }
    }

    this.#publish();
  }

  /** A fixed port is tried once; otherwise a few random free ones. */
  async #open(port: number | undefined): Promise<Listener> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#listen(port ?? randomPort());
      } catch (error) {
        if (port !== undefined || !(error instanceof Error && errorCode(error) === "EADDRINUSE") || attempt >= 9)
          throw error;
      }
    }
  }

  async #listen(port: number): Promise<Listener> {
    let listener: Listener | undefined;

    const options = {
      port,
      identity: this.#identity!,
      route: (socket: TLSSocket) => this.#route(socket),
      // A port reserved for a pending settings write must not accept connections until it is published.
      accepts: (socket: Socket) =>
        Boolean(listener && (listener === this.#listener || this.#retiring.has(listener))) &&
        acceptsNetwork(this.#settings.allowedNetworks, this.#destinations, socket),
      ...(this.options.log && { log: this.options.log }),
    };

    listener = await (this.options.host
      ? openListener({ ...options, host: this.options.host })
      : openEverywhere(options));

    return listener;
  }

  #route(socket: TLSSocket) {
    if (socket.getPeerCertificate()?.raw && this.role !== "desktop") return undefined;

    return this.#services.get(socket.getPeerCertificate()?.raw ? "link" : "device");
  }

  /** A new port opens before the old one closes, so a busy port changes nothing. */
  async #changePort(requested: number | undefined) {
    if (this.options.port !== undefined)
      throw new ConnectError("This server's configuration sets the port.", Code.FailedPrecondition);

    if (requested !== undefined && (!Number.isInteger(requested) || requested < 1 || requested > 65535))
      throw new ConnectError("Enter a port from 1 to 65535", Code.InvalidArgument);
    let candidate: Listener | undefined;

    if (this.#settings.enabled && (requested === undefined || requested !== this.#listener?.port)) {
      try {
        candidate = await this.#open(requested);
      } catch (error) {
        throw new ConnectError(
          listenError(error instanceof Error ? errorCode(error) : "", requested ?? 0),
          Code.FailedPrecondition,
        );
      }
    }

    try {
      await this.#save({ ...this.#settings, port: candidate?.port ?? requested ?? null });
    } catch (error) {
      await candidate?.close();
      throw error;
    }

    const previous = candidate && this.#listener;

    if (candidate) {
      this.#listener = candidate;
      this.#error = "";
    }

    this.#publish();

    if (previous) {
      const retiring = previous;
      this.#retiring.add(retiring);
      // Publish routes first, then let the initiating response and old overview streams flush.
      void retiring.close(5000).then(() => this.#retiring.delete(retiring));
    }
  }

  async #save(settings: NetworkSettings) {
    await saveSettings(this.options.store, settings);
    this.#settings = settings;
  }

  #publish() {
    const routes = mobileRoutesFromNetwork(this.status());
    const key = JSON.stringify([this.#listener?.port, routes, this.#settings.allowedNetworks, this.#error]);

    if (key === this.#published) return;
    this.#published = key;

    for (const listener of this.#changes) listener();
  }

  #serial<A>(run: () => Promise<A>): Promise<A> {
    const next = this.#queue.then(run, run);
    // The caller receives next; keep the queue available after a failed operation.
    this.#queue = next.catch(() => {});

    return next;
  }
}
