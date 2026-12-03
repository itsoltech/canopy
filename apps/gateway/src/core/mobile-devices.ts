import { runDatabase } from "../database-runner.ts";
import { messageTimestamp } from "../sql-values.ts";
import { createHash, randomBytes } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import type { CoreRuntime } from "./core.ts";
import type { NetworkAccess } from "../network/network.ts";
import { revokeMobileEntry } from "../push/device-revocation.ts";
import {
  createMobilePairing,
  mobileDeviceRows,
  pairMobileDevice,
  seenDevice,
  type DeviceRow,
  type PairingRow,
} from "../store/mobile-devices.ts";
import { DeviceAuthCache, type DeviceIdentity } from "./device-auth-cache.ts";
import { PairingAttempts, pairingClient, pairingPeer } from "./pairing-attempts.ts";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const device = (row: DeviceRow) =>
  create(ui.MobileDeviceSchema, {
    id: row.id,
    name: row.name,
    platform: row.platform,
    pairingVersion: row.pairing_version,
    clientKind: row.client_kind,
    createdAt: messageTimestamp(row.created_at),
    ...(row.last_seen_at && { lastSeenAt: messageTimestamp(row.last_seen_at) }),
    ...(row.revoked_at && { revokedAt: messageTimestamp(row.revoked_at) }),
  });

const pairing = (row: PairingRow) =>
  create(ui.MobilePairingSchema, {
    id: row.id,
    expiresAt: messageTimestamp(row.expires_at),
    deviceId: row.device_id ?? "",
    clientKind: row.client_kind,
    ...(row.used_at && { usedAt: messageTimestamp(row.used_at) }),
    ...(row.revoked_at && { revokedAt: messageTimestamp(row.revoked_at) }),
  });

/** The trimmed device name, after checking the name and the platform for this client kind. */
function pairingName(request: ui.ExchangeMobilePairingRequest, kind: "mobile" | "desktop") {
  const name = request.name.trim();
  const platforms = kind === "desktop" ? ["linux", "darwin", "win32"] : ["ios", "android"];

  if (!name || name.length > 100 || /[\p{Cc}]/u.test(name) || !platforms.includes(request.platform))
    throw new ConnectError("Enter a device name (1–100 characters) and a supported platform", Code.InvalidArgument);

  return name;
}

/** Keep SQL/driver diagnostics away from the pairing and bearer-secret boundary. */
export async function mobileGuard<A>(run: () => Promise<A>): Promise<A> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConnectError) throw error;
    throw new ConnectError("Mobile device operation failed. Refresh and try again.", Code.FailedPrecondition);
  }
}

export class MobileDevices {
  readonly #attempts: PairingAttempts;
  readonly #auth: DeviceAuthCache;
  readonly #streams = new Map<string, Set<AbortController>>();
  constructor(
    readonly options: {
      runtime: CoreRuntime;
      userId: string;
      network: () => Pick<NetworkAccess, "origins" | "fingerprint"> | undefined;
      publish: (update: ui.OverviewUpdate) => void;
      /** Clock for the pairing budget and the authentication cache. */
      now?: () => number;
    },
  ) {
    this.#attempts = new PairingAttempts(options.now);
    this.#auth = new DeviceAuthCache(options.now);
  }

  networkRoutes() {
    const network = this.options.network();

    return create(ui.MobileRoutesSchema, {
      fingerprint: network?.fingerprint ?? "",
      addresses: network?.origins() ?? [],
    });
  }

  routes = (router: ConnectRouter) => {
    router.service(ui.MobilePairingService, {
      exchangeMobilePairing: (request, ctx) =>
        mobileGuard(() => this.exchange(request, "mobile", ctx.values.get(pairingPeer))),
    });
    router.service(ui.DesktopPairingService, {
      exchangeDesktopPairing: (request, ctx) =>
        mobileGuard(() => this.exchange(request, "desktop", ctx.values.get(pairingPeer))),
    });
  };

  async list() {
    const { runtime, userId } = this.options;
    const routes = this.networkRoutes();

    const { devices, pairings } = await runDatabase(runtime, mobileDeviceRows(userId));

    return create(ui.GetMobileDevicesResponseSchema, {
      gatewayUrl: routes.addresses[0] ?? "",
      routes,
      devices: devices.map(device),
      pairings: pairings.map(pairing),
    });
  }

  async create(kind: "mobile" | "desktop" = "mobile") {
    const { runtime, userId } = this.options;
    const routes = this.networkRoutes();

    if (!routes.addresses.length)
      throw new ConnectError(
        "Turn on Network access and connect this computer to a network, or add a hostname.",
        Code.FailedPrecondition,
      );
    // Hex avoids modulo bias and is easy to type: 16 characters = 64 random bits.
    const raw = randomBytes(8).toString("hex").toUpperCase();
    const code = raw.match(/.{4}/g)!.join("-");

    const row = await runDatabase(runtime, createMobilePairing(userId, digest(raw), kind));

    const value = pairing(row);
    this.options.publish(create(ui.OverviewUpdateSchema, { change: { case: "mobilePairing", value } }));

    return create(ui.CreateMobilePairingResponseSchema, {
      pairing: value,
      code,
      gatewayUrl: routes.addresses[0] ?? "",
      routes,
    });
  }

  /** `peer` is the socket's remote address; without one the request shares the unknown-peer budget. */
  async exchange(request: ui.ExchangeMobilePairingRequest, kind: "mobile" | "desktop" = "mobile", peer?: string) {
    // Metadata errors spend no budget, so they cannot use up the process ceiling for other clients.
    const name = pairingName(request, kind);
    // Budgets per client address and per process: proxy headers and caller-supplied codes cannot reset them.
    const refund = this.#attempts.reserve(pairingClient(peer));

    try {
      const response = await this.#pair(request, kind, name);
      refund();

      return response;
    } catch (error) {
      // Only a rejected code costs the client an attempt; outages do not.
      if (!(error instanceof ConnectError && error.code === Code.Unauthenticated)) refund();
      throw error;
    }
  }

  async #pair(request: ui.ExchangeMobilePairingRequest, kind: "mobile" | "desktop", name: string) {
    const invalid = () =>
      new ConnectError("Pairing code is invalid, expired, revoked or already used", Code.Unauthenticated);

    const code = request.code.replace(/[\s-]/g, "").toUpperCase();

    if (!/^[A-F0-9]{16}$/.test(code)) throw invalid();

    const { runtime, userId } = this.options;
    const token = `canopy_${kind === "desktop" ? "desktop" : "device"}_${randomBytes(32).toString("base64url")}`;

    const paired = await runDatabase(
      runtime,
      pairMobileDevice(userId, {
        codeHash: digest(code),
        kind,
        name,
        platform: request.platform,
        tokenHash: digest(token),
      }),
    );

    const result = paired && { device: device(paired.device), pairing: pairing(paired.pairing) };

    if (!result) throw invalid();
    this.options.publish(create(ui.OverviewUpdateSchema, { change: { case: "mobilePairing", value: result.pairing } }));
    this.options.publish(create(ui.OverviewUpdateSchema, { change: { case: "mobileDevice", value: result.device } }));

    return create(ui.ExchangeMobilePairingResponseSchema, {
      device: result.device,
      deviceToken: token,
      routes: this.networkRoutes(),
    });
  }

  /** The device behind a token, or undefined when the token is unknown or revoked. */
  authenticate(token: string) {
    return this.#verify(token, (identity) => identity);
  }

  /**
   * Authenticates and registers `controller` for revocation in one synchronous step, so a concurrent
   * `revoke` either fails the check or aborts the registered controller.
   */
  admit(token: string, controller: AbortController) {
    return this.#verify(token, (identity) => ({ identity, release: this.track(identity.deviceId, controller) }));
  }

  async #verify<A>(token: string, accept: (identity: DeviceIdentity) => A): Promise<A | undefined> {
    if (!/^canopy_(device|desktop)_[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const hash = digest(token);
    const cached = this.#auth.get(hash);

    if (cached) return accept(cached);
    const check = this.#auth.begin();

    try {
      const identity = await this.#read(hash);

      // No await between the revocation check and `accept`.
      return identity && this.#auth.admit(hash, identity, check) ? accept(identity) : undefined;
    } finally {
      check.end();
    }
  }

  #read(hash: string): Promise<DeviceIdentity | undefined> {
    const { runtime, userId, publish } = this.options;

    return mobileGuard(async () => {
      // Cache misses check revocation here; `revoke` drops cached entries.
      const row = await runDatabase(runtime, seenDevice(userId, hash));

      if (!row) return undefined;

      if (row.firstSeen)
        publish(create(ui.OverviewUpdateSchema, { change: { case: "mobileDevice", value: device(row.firstSeen) } }));

      return { deviceId: row.id, userId, clientKind: row.clientKind };
    });
  }

  /** Revoke cancels already open streams as well as denying the next RPC. Single gateway process. */
  track(id: string, controller: AbortController): () => void {
    let set = this.#streams.get(id);

    if (!set) {
      set = new Set();
      this.#streams.set(id, set);
    }

    set.add(controller);

    return () => {
      set.delete(controller);

      if (!set.size && this.#streams.get(id) === set) this.#streams.delete(id);
    };
  }

  async revoke(id: string, kind: "device" | "pairing") {
    if (!uuid(id)) throw new ConnectError("Device or invitation not found", Code.NotFound);

    try {
      await this.#revoke(id, kind);
    } finally {
      // Also after a failed or unknown outcome: dropping a cache entry only costs one database read.
      if (kind === "device") this.#auth.forget(id.toLowerCase());
    }
  }

  /** Forgets cached authentications after the device table changed outside `revoke`. */
  reset() {
    this.#auth.reset();
  }

  /** Stops caching authentications; later requests read the database. */
  close() {
    this.#auth.close();
  }

  async #revoke(id: string, kind: "device" | "pairing") {
    const { runtime, userId } = this.options;

    const result = await runDatabase(runtime, revokeMobileEntry(userId, id, kind));

    if (!result) throw new ConnectError("Device or pending invitation not found", Code.NotFound);

    if ("platform" in result) {
      // Synchronously with the cache invalidation in `revoke`: no request admitted before it stays open.
      this.#auth.forget(result.id);

      for (const controller of this.#streams.get(result.id) ?? [])
        controller.abort(new ConnectError("Device revoked", Code.Unauthenticated));
      this.#streams.delete(result.id);
      this.options.publish(
        create(ui.OverviewUpdateSchema, { change: { case: "mobileDevice", value: device(result) } }),
      );
    } else
      this.options.publish(
        create(ui.OverviewUpdateSchema, { change: { case: "mobilePairing", value: pairing(result) } }),
      );
  }
}
