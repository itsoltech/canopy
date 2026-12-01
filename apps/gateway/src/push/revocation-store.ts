import { databaseNow, secondsFromNow, rowLock } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { GrantScope, PushPlatform } from "./subscriptions.ts";

type PushRevocation = {
  id: string;
  device_id: string;
  platform: PushPlatform;
  expo_token_hash: Uint8Array;
  encrypted_bearer: Uint8Array;
};

export function retirePushGrant(sql: SqlClient.SqlClient, owner: string, device: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const grants = yield* sql<PushRevocation & { origin: string }>`DELETE FROM mobile_push_grants
        WHERE device_id IN (SELECT id FROM mobile_devices WHERE id = ${device} AND owner_user_id = ${owner})
        RETURNING id, device_id, origin, platform, expo_token_hash, encrypted_bearer`;

      const grant = grants[0];

      if (!grant) return [];
      yield* sql`INSERT INTO mobile_push_revocations (id, owner_user_id, device_id, origin, platform, expo_token_hash, encrypted_bearer)
        VALUES (${grant.id}, ${owner}, ${grant.device_id}, ${grant.origin}, ${grant.platform}, ${grant.expo_token_hash}, ${grant.encrypted_bearer})`;

      return [{ id: grant.id, origin: grant.origin, platform: grant.platform, expo_token_hash: grant.expo_token_hash }];
    }),
  );
}

export const enqueuePushRevocation = (owner: string, device: string, scope: GrantScope, bearer: Buffer) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`INSERT INTO mobile_push_revocations
      (id, owner_user_id, device_id, origin, platform, expo_token_hash, encrypted_bearer)
      VALUES (${crypto.randomUUID()}, ${owner}, ${device}, ${scope.origin}, ${scope.platform},
        ${scope.tokenHash}, ${bearer})`;
  });

export const claimPushRevocations = (owner: string, origin: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<PushRevocation>`UPDATE mobile_push_revocations SET next_attempt_at = ${secondsFromNow(sql, 60)} WHERE id IN (
      SELECT id FROM mobile_push_revocations WHERE owner_user_id = ${owner} AND origin = ${origin}
        AND expires_at > ${databaseNow(sql)} AND next_attempt_at <= ${databaseNow(sql)}
      ORDER BY next_attempt_at LIMIT 8 ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}
    ) RETURNING id, device_id, platform, expo_token_hash, encrypted_bearer`;
  });

export const settlePushRevocation = (owner: string, id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`DELETE FROM mobile_push_revocations WHERE owner_user_id = ${owner} AND id = ${id}`;
  });
