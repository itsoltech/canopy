import { rowLock, databaseNow, secondsFromNow } from "./storage-sql.ts";
import { wallTime } from "../sql-values.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export type DeviceRow = {
  id: string;
  name: string;
  platform: string;
  created_at: Date | string;
  last_seen_at: Date | string | null;
  revoked_at: Date | string | null;
  pairing_version: number;
  client_kind: string;
};

export type PairingRow = {
  id: string;
  expires_at: Date | string;
  used_at: Date | string | null;
  revoked_at: Date | string | null;
  device_id: string | null;
  client_kind: string;
};

export type PairingKind = "mobile" | "desktop";

/** The owner's devices and the invitations of the last day. */
export function mobileDeviceRows(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const devices =
      yield* sql<DeviceRow>`SELECT * FROM mobile_devices WHERE owner_user_id = ${owner} ORDER BY created_at DESC`;

    const pairings = yield* sql<PairingRow>`SELECT * FROM mobile_pairings WHERE owner_user_id = ${owner}
        AND created_at > ${secondsFromNow(sql, -86400)} ORDER BY created_at DESC LIMIT 100`;

    return { devices, pairings };
  });
}

/** A ten-minute invitation; the owner lock bounds pending invitations to 20. */
export function createMobilePairing(owner: string, codeHash: string, kind: PairingKind) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`SELECT id FROM users WHERE id = ${owner} ${rowLock(sql)}`;

        const pending = yield* sql`SELECT id FROM mobile_pairings WHERE owner_user_id = ${owner}
          AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${databaseNow(sql)}`;

        if (pending.length >= 20) return yield* Effect.fail(new Error("too many invitations"));

        const rows =
          yield* sql<PairingRow>`INSERT INTO mobile_pairings (id, owner_user_id, code_hash, expires_at, client_kind)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${codeHash}, ${secondsFromNow(sql, 600)}, ${kind}) RETURNING *`;

        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${`${kind}.pairing.create`}, 'mobile_pairing', ${rows[0]!.id})`;

        return rows[0]!;
      }),
    );
  });
}

export interface PairedDevice {
  codeHash: string;
  kind: PairingKind;
  name: string;
  platform: string;
  tokenHash: string;
}

/** Spend a live invitation on a new device; undefined when the code is invalid, expired, revoked or used. */
export function pairMobileDevice(owner: string, { codeHash, kind, name, platform, tokenHash }: PairedDevice) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<PairingRow>`SELECT * FROM mobile_pairings WHERE code_hash = ${codeHash}
          AND owner_user_id = ${owner} AND client_kind = ${kind}
          AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${databaseNow(sql)} ${rowLock(sql)}`;

        const row = rows[0];

        if (!row) return undefined;

        const eligible =
          yield* sql`SELECT id FROM mobile_pairings WHERE id = ${row.id} AND expires_at > ${wallTime(sql)}`;

        if (!eligible.length) return undefined;

        const devices =
          yield* sql<DeviceRow>`INSERT INTO mobile_devices (id, owner_user_id, name, platform, token_hash, last_seen_at, pairing_version, client_kind)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${name}, ${platform}, ${tokenHash},
          CASE WHEN ${kind} = 'desktop' THEN NULL ELSE ${databaseNow(sql)} END, 2, ${kind}) RETURNING *`;

        const paired =
          yield* sql<PairingRow>`UPDATE mobile_pairings SET used_at = ${wallTime(sql)}, device_id = ${devices[0]!.id}
          WHERE id = ${row.id} RETURNING *`;

        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${`${kind}.pair`}, 'mobile_device', ${devices[0]!.id})`;

        return { device: devices[0]!, pairing: paired[0]! };
      }),
    );
  });
}

/**
 * The live device behind a token hash, recording when it was last seen (once per minute). `firstSeen` is set when
 * this request changed a paired desktop to seen.
 */
export function seenDevice(owner: string, tokenHash: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{
      id: string;
      client_kind: string;
      last_seen_at: Date | string | null;
    }>`SELECT id, client_kind, last_seen_at FROM mobile_devices WHERE token_hash = ${tokenHash}
        AND owner_user_id = ${owner} AND revoked_at IS NULL AND pairing_version = 2`;

    const row = rows[0];

    if (!row) return undefined;

    if (row.client_kind === "desktop" && row.last_seen_at === null) {
      // Only the first authenticated request changes the device from paired to seen.
      const [firstSeen] = yield* sql<DeviceRow>`UPDATE mobile_devices SET last_seen_at = ${databaseNow(sql)}
            WHERE id = ${row.id} AND revoked_at IS NULL AND last_seen_at IS NULL
            RETURNING id, name, platform, created_at, last_seen_at, revoked_at, pairing_version, client_kind`;

      return { id: row.id, clientKind: row.client_kind, firstSeen };
    }

    yield* sql`UPDATE mobile_devices SET last_seen_at = ${databaseNow(sql)} WHERE id = ${row.id}
            AND (last_seen_at IS NULL OR last_seen_at < ${secondsFromNow(sql, -60)})`;

    return { id: row.id, clientKind: row.client_kind, firstSeen: undefined };
  });
}

/** An owned, active desktop worker that presents this credential hash. */
export const desktopWorkerCredential = (owner: string, workerId: string, credentialHash: string) =>
  SqlClient.SqlClient.use(
    (sql) => sql`SELECT id FROM workers
            WHERE CAST(id AS TEXT) = ${workerId} AND credential_hash = ${credentialHash}
            AND owner_user_id = ${owner} AND revoked_at IS NULL AND archived_at IS NULL
            AND capabilities->'update'->>'installKind' = 'desktop'`,
  ).pipe(Effect.map((rows) => rows.length > 0));
