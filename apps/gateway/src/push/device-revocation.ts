import { databaseNow } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { DeviceRow, PairingRow } from "../store/mobile-devices.ts";
import { retirePushGrant } from "./revocation-store.ts";

/** Revoke a device with its push enrollment, grant and subscriptions, or an unused invitation. */
export function revokeMobileEntry(owner: string, id: string, kind: "device" | "pairing") {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows =
          kind === "device"
            ? yield* sql<DeviceRow>`UPDATE mobile_devices SET revoked_at = coalesce(revoked_at, ${databaseNow(sql)}) WHERE id = ${id} AND owner_user_id = ${owner} RETURNING *`
            : yield* sql<PairingRow>`UPDATE mobile_pairings SET revoked_at = coalesce(revoked_at, ${databaseNow(sql)}) WHERE id = ${id} AND owner_user_id = ${owner} AND used_at IS NULL RETURNING *`;

        const [revoked] = rows;

        if (!revoked) return undefined;

        if (kind === "device") {
          yield* sql`DELETE FROM mobile_push_enrollments WHERE device_id = ${revoked.id}`;
          yield* retirePushGrant(sql, owner, revoked.id);
          yield* sql`DELETE FROM mobile_push_subscriptions WHERE device_id = ${revoked.id}`;
        }

        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${`${revoked.client_kind}.${kind}.revoke`}, ${`mobile_${kind}`}, ${revoked.id})`;

        return revoked;
      }),
    );
  });
}
