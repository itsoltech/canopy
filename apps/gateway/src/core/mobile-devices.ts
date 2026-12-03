import { runDatabase } from "../database-runner.ts";
import { rowLock, databaseNow, secondsFromNow } from "../store/storage-sql.ts";
import { wallTime, messageTimestamp } from "../sql-values.ts";
import { createHash, randomBytes } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createContextKey, type ConnectRouter } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { CoreRuntime } from "./core.ts";
import type { NetworkAccess } from "../network/network.ts";
import { retirePushGrant } from "../push/revocation-store.ts";
import { DeviceAuthCache, type DeviceIdentity } from "./device-auth-cache.ts";
import { PairingAttempts, pairingClient, pairingPeer } from "./pairing-attempts.ts";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export const mobileIdentity = createContextKey<DeviceIdentity | undefined>(undefined);

type DeviceRow = {
  id: string;
  name: string;
  platform: string;
  created_at: Date | string;
  last_seen_at: Date | string | null;
  revoked_at: Date | string | null;
  pairing_version: number;
  client_kind: string;
};

type PairingRow = {
  id: string;
  expires_at: Date | string;
  used_at: Date | string | null;
  revoked_at: Date | string | null;
  device_id: string | null;
  client_kind: string;
};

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

    return runDatabase(
      runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const devices =
          yield* sql<DeviceRow>`SELECT * FROM mobile_devices WHERE owner_user_id = ${userId} ORDER BY created_at DESC`;

        const pairings = yield* sql<PairingRow>`SELECT * FROM mobile_pairings WHERE owner_user_id = ${userId}
        AND created_at > ${secondsFromNow(sql, -86400)} ORDER BY created_at DESC LIMIT 100`;

        return create(ui.GetMobileDevicesResponseSchema, {
          gatewayUrl: routes.addresses[0] ?? "",
          routes,
          devices: devices.map(device),
          pairings: pairings.map(pairing),
        });
      }),
    );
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

    const row = await runDatabase(
      runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`SELECT id FROM users WHERE id = ${userId} ${rowLock(sql)}`;

            const pending = yield* sql`SELECT id FROM mobile_pairings WHERE owner_user_id = ${userId}
          AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${databaseNow(sql)}`;

            if (pending.length >= 20) return yield* Effect.fail(new Error("too many invitations"));

            const rows =
              yield* sql<PairingRow>`INSERT INTO mobile_pairings (id, owner_user_id, code_hash, expires_at, client_kind)
          VALUES (${Bun.randomUUIDv7()}, ${userId}, ${digest(raw)}, ${secondsFromNow(sql, 600)}, ${kind}) RETURNING *`;

            yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${userId}, ${`${kind}.pairing.create`}, 'mobile_pairing', ${rows[0]!.id})`;

            return rows[0]!;
          }),
        );
      }),
    );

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

    const result = await runDatabase(
      runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<PairingRow>`SELECT * FROM mobile_pairings WHERE code_hash = ${digest(code)}
          AND owner_user_id = ${userId} AND client_kind = ${kind}
          AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${databaseNow(sql)} ${rowLock(sql)}`;

            const row = rows[0];

            if (!row) return undefined;

            const eligible =
              yield* sql`SELECT id FROM mobile_pairings WHERE id = ${row.id} AND expires_at > ${wallTime(sql)}`;

            if (!eligible.length) return undefined;

            const devices =
              yield* sql<DeviceRow>`INSERT INTO mobile_devices (id, owner_user_id, name, platform, token_hash, last_seen_at, pairing_version, client_kind)
          VALUES (${Bun.randomUUIDv7()}, ${userId}, ${name}, ${request.platform}, ${digest(token)},
          CASE WHEN ${kind} = 'desktop' THEN NULL ELSE ${databaseNow(sql)} END, 2, ${kind}) RETURNING *`;

            const paired =
              yield* sql<PairingRow>`UPDATE mobile_pairings SET used_at = ${wallTime(sql)}, device_id = ${devices[0]!.id}
          WHERE id = ${row.id} RETURNING *`;

            yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${userId}, ${`${kind}.pair`}, 'mobile_device', ${devices[0]!.id})`;

            return { device: device(devices[0]!), pairing: pairing(paired[0]!) };
          }),
        );
      }),
    );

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

    return mobileGuard(() =>
      runDatabase(
        runtime,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          // Cache misses check revocation here; `revoke` drops cached entries. last_seen is written once per minute.
          const rows = yield* sql<{
            id: string;
            client_kind: string;
            last_seen_at: Date | string | null;
          }>`SELECT id, client_kind, last_seen_at FROM mobile_devices WHERE token_hash = ${hash}
        AND owner_user_id = ${userId} AND revoked_at IS NULL AND pairing_version = 2`;

          const row = rows[0];

          if (!row) return undefined;

          if (row.client_kind === "desktop" && row.last_seen_at === null) {
            // Only the first authenticated request changes the device from paired to seen.
            const [firstSeen] = yield* sql<DeviceRow>`UPDATE mobile_devices SET last_seen_at = ${databaseNow(sql)}
            WHERE id = ${row.id} AND revoked_at IS NULL AND last_seen_at IS NULL
            RETURNING id, name, platform, created_at, last_seen_at, revoked_at, pairing_version, client_kind`;

            if (firstSeen)
              publish(create(ui.OverviewUpdateSchema, { change: { case: "mobileDevice", value: device(firstSeen) } }));
          } else {
            yield* sql`UPDATE mobile_devices SET last_seen_at = ${databaseNow(sql)} WHERE id = ${row.id}
            AND (last_seen_at IS NULL OR last_seen_at < ${secondsFromNow(sql, -60)})`;
          }

          return { deviceId: row.id, userId, clientKind: row.client_kind };
        }),
      ),
    );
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

    const result = await runDatabase(
      runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const rows =
              kind === "device"
                ? yield* sql<DeviceRow>`UPDATE mobile_devices SET revoked_at = coalesce(revoked_at, ${databaseNow(sql)}) WHERE id = ${id} AND owner_user_id = ${userId} RETURNING *`
                : yield* sql<PairingRow>`UPDATE mobile_pairings SET revoked_at = coalesce(revoked_at, ${databaseNow(sql)}) WHERE id = ${id} AND owner_user_id = ${userId} AND used_at IS NULL RETURNING *`;

            const [revoked] = rows;

            if (!revoked) return undefined;

            if (kind === "device") {
              yield* sql`DELETE FROM mobile_push_enrollments WHERE device_id = ${revoked.id}`;
              yield* retirePushGrant(sql, userId, revoked.id);
              yield* sql`DELETE FROM mobile_push_subscriptions WHERE device_id = ${revoked.id}`;
            }

            yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${userId}, ${`${revoked.client_kind}.${kind}.revoke`}, ${`mobile_${kind}`}, ${revoked.id})`;

            return revoked;
          }),
        );
      }),
    );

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
