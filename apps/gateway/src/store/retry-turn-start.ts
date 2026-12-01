import { withSqliteContext } from "@canopy/db/sqlite-client";
import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";
import { fromBinary, toBinary, type JsonValue } from "@bufbuild/protobuf";
import { CommandSchema, type Command } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { storageJson } from "./event-text.ts";

/** Replace a rejected command atomically, retaining the turn, note bindings, ordinal and original expiry. */
export const retryTurnStart = (sql: SqlClient.SqlClient, commandId: string, result: JsonValue) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const thread = (yield* sql<{ id: string; closed: boolean }>`
        SELECT t.id, (t.archived_at IS NOT NULL OR t.deleted_at IS NOT NULL) AS closed
        FROM threads t JOIN worker_commands c ON c.thread_id = t.id
        WHERE c.id = ${commandId} ${rowLock(sql, sql`FOR UPDATE OF t`)}`)[0];

      if (!thread) return undefined;

      const rejected = (yield* sql<{
        worker_id: string;
        turn_id: string;
        payload: Uint8Array;
        expires_at: Date | string;
        sandbox_digest: string | null;
      }>`
        UPDATE worker_commands SET status = 'failed', result = ${JSON.stringify(storageJson(result))},
          completed_at = ${databaseNow(sql)}
        WHERE id = ${commandId} AND kind = 'startTurn' AND status IN ('pending', 'delivered')
        RETURNING worker_id, turn_id, payload, expires_at, sandbox_digest`)[0];

      if (!rejected || thread.closed) return undefined;

      const queued = yield* sql<{
        switched: boolean;
      }>`SELECT provider_switch IS NOT NULL AS switched FROM turns WHERE id = ${rejected.turn_id} AND status = 'queued'`;

      if (!queued[0]) return undefined;

      const command: Command = fromBinary(CommandSchema, rejected.payload);
      command.commandId = Bun.randomUUIDv7();

      const insert = sql`
        INSERT INTO worker_commands (id, worker_id, thread_id, turn_id, kind, payload, expires_at, delivered_epoch, sandbox_digest)
        VALUES (${command.commandId}, ${rejected.worker_id}, ${thread.id},
          ${rejected.turn_id}, 'startTurn', ${toBinary(CommandSchema, command)}, ${rejected.expires_at}, 0, ${rejected.sandbox_digest})`;

      if (queued[0].switched && isSqlite(sql))
        yield* withSqliteContext(sql, "canopy.provider_switch_start", rejected.turn_id, insert);
      else {
        if (queued[0].switched) yield* sql`SELECT set_config('canopy.provider_switch_start',${rejected.turn_id},true)`;
        yield* insert;
      }

      return command;
    }),
  );
