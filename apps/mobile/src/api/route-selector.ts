import { gatewayOrigin } from "./client";
import { ConnectionRecovery } from "@canopy/client-state/connection-recovery";
import { RouteDiagnostics, routeKind, type RouteOutcome } from "./route-diagnostics";
import { FAILED_FOR, raceRoutes } from "./route-race";
import { probeRoute } from "./route-probe";
import type { MobileConnection, MobileRouteAnnouncement, PinnedTransport } from "./routes";

/** Identity ties responses to one selection, including when a failed address is selected again. */
export interface SelectedRoute {
  address: string;
}

/** A route stays selected until failure or reset. Elapsed time and quiet streams never start probes. */
export class RouteSelector {
  addresses: string[];
  readonly diagnostics: RouteDiagnostics;
  readonly failed = new Map<string, number>();
  generation = 0;
  #chosen: SelectedRoute | undefined;
  #racing: Promise<SelectedRoute> | undefined;
  #controller = new AbortController();
  #manualAddress: string | undefined;
  #lastAddress: string | undefined;
  #tailscale: string[];
  #unsaved: boolean;
  readonly #recovery = new ConnectionRecovery();
  #failure: Error | undefined;

  constructor(
    readonly saved: MobileConnection,
    readonly transport: PinnedTransport,
    readonly planned: () => boolean,
  ) {
    this.addresses = normalizedRoutes(saved.addresses);
    this.#tailscale = detectedTailnetRoutes(saved, this.addresses);
    this.#manualAddress = saved.manualAddress && gatewayOrigin(saved.manualAddress);
    this.#lastAddress = this.#candidates().includes(saved.lastAddress ?? "") ? saved.lastAddress : undefined;
    this.#unsaved = saved.addresses.join() !== this.addresses.join() || this.#lastAddress !== saved.lastAddress;
    this.diagnostics = new RouteDiagnostics(this.#candidates(), this.#manualAddress);
  }

  connection() {
    return {
      fingerprint: this.saved.fingerprint,
      addresses: this.addresses,
      manualAddress: this.#manualAddress,
      detectedTailscaleAddresses: this.#tailscale,
      ...(this.#lastAddress && { lastAddress: this.#lastAddress }),
    };
  }

  async select(signal?: AbortSignal | null): Promise<SelectedRoute> {
    signal?.throwIfAborted();

    if (this.#chosen) return this.#chosen;

    // Independent streams and unary reads share the failed race's cooldown, not just its in-flight promise.
    if (this.#failure && Date.now() < (this.#recovery.snapshot.retryAt ?? 0)) throw this.#failure;
    const generation = this.generation;
    const preferred = this.planned() ? this.#lastAddress : undefined;

    const shared = (this.#racing ??= (
      preferred
        ? probeRoute(this.transport, preferred, this.saved.fingerprint, this.#controller.signal, 2000).then(
            () => preferred,
          )
        : raceRoutes({
            candidates: this.order(),
            fingerprint: this.saved.fingerprint,
            transport: this.transport,
            diagnostics: this.diagnostics,
            failed: this.failed,
            signal: this.#controller.signal,
          })
    )
      .then((address) => {
        const route = { address };

        if (generation === this.generation) {
          this.#chosen = route;
          this.diagnostics.update({ active: address });
        }

        return route;
      })
      .catch((cause: Error) => {
        if (generation === this.generation && !this.planned()) {
          this.#failure = cause;
          this.diagnostics.update({ retryAt: this.#recovery.failed().retryAt });
        }

        throw cause;
      })
      .finally(() => {
        if (generation === this.generation) this.#racing = undefined;
      }));

    if (!signal) return shared;

    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      shared.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
  }

  #candidates(addresses = this.addresses) {
    return this.#manualAddress ? [...new Set([this.#manualAddress, ...addresses])] : addresses;
  }

  setManualAddress(address: string | undefined) {
    this.#manualAddress = address === undefined ? undefined : gatewayOrigin(address);
    // An explicit edit also releases a planned restart's preference for the old route.
    this.#lastAddress = undefined;
    this.reset();
  }

  order() {
    const rank = (address: string) => {
      if ((this.failed.get(address) ?? 0) > Date.now()) return 4;

      if (address === this.#manualAddress) return -1;

      // Avoid dependency on phone DNS when an equally pinned tailnet IP is available.
      if (routeKind(address) === "Tailscale" && !new URL(address).hostname.endsWith(".ts.net")) return 0;

      return address === this.#lastAddress ? 1 : 2;
    };

    return [...this.#candidates()].sort((a, b) => rank(a) - rank(b));
  }

  /** Headers and stream chunks/heartbeats are health evidence only for the still-current selection. */
  succeeded(route: SelectedRoute) {
    if (this.#chosen !== route) return false;
    this.#recovery.succeeded();
    this.#failure = undefined;

    if (this.diagnostics.snapshot().retryAt !== undefined) this.diagnostics.update({ retryAt: undefined });
    this.failed.delete(route.address);
    const changed = this.#unsaved || this.#lastAddress !== route.address;
    this.#unsaved = false;
    this.#lastAddress = route.address;

    return changed;
  }

  failedRequest(route: SelectedRoute, outcome: RouteOutcome, started: number) {
    if (this.#chosen !== route) return;
    this.failed.set(route.address, Date.now() + FAILED_FOR);
    this.#chosen = undefined;
    this.diagnostics.result(route.address, outcome, started, "request");
    this.diagnostics.update({ active: undefined });
  }

  update(routes: MobileRouteAnnouncement) {
    if (routes.fingerprint !== this.saved.fingerprint || !routes.addresses.length) return false;
    const addresses = normalizedRoutes(routes.addresses);
    const detected = detectedTailnetRoutes(routes, addresses);

    // Keep only automatic routes from this pairing, on the listener port the gateway still allows.
    const retained = this.#tailscale
      .filter(
        (address) =>
          !addresses.includes(address) && Number(new URL(address).port || 443) === routes.disconnectedTailscalePort,
      )
      .slice(0, MAX_ROUTES - addresses.length);

    addresses.push(...retained);
    const tailscale = [...detected, ...retained];
    const metadataChanged = tailscale.join() !== this.#tailscale.join();
    this.#tailscale = tailscale;

    if (addresses.join() === this.addresses.join()) return metadataChanged;

    if (!this.#chosen || !this.#candidates(addresses).includes(this.#chosen.address)) {
      this.reset(addresses);

      return true;
    }

    // An unrelated interface or hostname changed; keep the working connection and its streams.
    this.addresses = addresses;
    this.diagnostics.reset(this.#candidates(), this.#chosen.address, this.#manualAddress);

    return true;
  }

  reset(addresses = this.addresses) {
    this.generation++;
    this.#controller.abort();
    this.#controller = new AbortController();
    this.#racing = undefined;
    this.#chosen = undefined;
    this.#failure = undefined;
    this.#recovery.resetBackoff();
    this.failed.clear();
    this.addresses = addresses;

    const candidates = this.#candidates();

    if (!candidates.includes(this.#lastAddress ?? "")) this.#lastAddress = undefined;
    this.diagnostics.reset(candidates, undefined, this.#manualAddress);
    this.transport.reset();
  }
}

const MAX_ROUTES = 32;

function detectedTailnetRoutes(routes: MobileConnection, normalized: string[]) {
  const marked = new Set(
    routes.addresses
      .filter((address) => routes.detectedTailscaleAddresses?.includes(address))
      .map((address) => gatewayOrigin(address)),
  );

  return normalized.filter((address) => marked.has(address));
}

export function normalizedRoutes(addresses: string[]) {
  if (!addresses.length || addresses.length > MAX_ROUTES)
    throw new Error("A pairing needs between 1 and 32 addresses.");

  const routes = [...new Set(addresses.map((a) => gatewayOrigin(a)))].filter((address) => {
    const host = new URL(address).hostname;
    const parts = host.split(".").map(Number);

    const privateLan =
      parts[0] === 10 ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31);

    // Older gateways advertised virtual LAN network addresses. Pairing has no subnet mask;
    // conservatively ignore private IPv4 .0 candidates, leaving tailnet and public host routes alone.
    return !(parts.length === 4 && privateLan && parts[3] === 0);
  });

  if (!routes.length) throw new Error("A pairing needs between 1 and 32 addresses.");

  return routes;
}
