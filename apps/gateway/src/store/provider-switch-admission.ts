import { withSqliteContext } from "@canopy/db/sqlite-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { requireAcpInstance } from "./acp-instances.ts";
import { isSqlite } from "./storage-sql.ts";

export function checkAcpSwitchInstance(owner: string, worker: string | null, profileId: string) {
  return SqlClient.SqlClient.use((sql) => requireAcpInstance(sql, owner, worker, profileId));
}

export function journalAcknowledged(workerId: string, journalId: string, threadId: string, through: bigint) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`SELECT 1 FROM worker_journal_cursors
      WHERE worker_id=${workerId} AND journal_id=${journalId}
      AND thread_id=${threadId} AND acked_seq>=${through}`.pipe(Effect.map((rows) => rows.length > 0));
  });
}

export function withProviderSwitchStart<A, E, R>(turnId: string, enqueue: Effect.Effect<A, E, R>) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* isSqlite(sql)
      ? withSqliteContext(sql, "canopy.provider_switch_start", turnId, enqueue)
      : Effect.andThen(sql`SELECT set_config('canopy.provider_switch_start',${turnId},true)`, enqueue);
  });
}
