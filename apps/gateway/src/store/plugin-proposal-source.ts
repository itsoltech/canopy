import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { CallSource } from "./agent-bus-types.ts";
import { Invalid } from "./errors.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "./module-access.ts";
import type { ThreadRow } from "./rows.ts";
import { isSqlite, rowLock } from "./storage-sql.ts";
import { STARTED_BY_BOT } from "./thread-select.ts";

export const PLUGIN_PROPOSAL_TURN_REQUIRED = "Plugin proposals require a message from the owner in a private thread.";

export function pluginProposalThread(row: ThreadRow): boolean {
  return (
    row.runtime === "worker" &&
    (row.origin === "user" || row.origin === "agent") &&
    row.interaction_route === "human" &&
    !row.memory_audience &&
    !row.remote_parent_ref &&
    !row.started_by_bot
  );
}

/** Recheck the authority as part of the same transaction that writes the proposed attachment. */
export function lockPluginProposalSource(sql: SqlClient.SqlClient, source: CallSource, owner: string, worker: string) {
  return Effect.gen(function* () {
    if (!(yield* lockedOwnerModule(sql, owner, "threads")))
      return yield* Effect.fail(new Invalid(moduleDisabledMessage("threads")));

    const thread = yield* sql`SELECT t.id FROM threads t WHERE t.id=${source.threadId} AND t.owner_user_id=${owner}
      AND t.worker_id=${worker} AND t.runtime='worker'
      AND t.origin IN ('user','agent')
      AND t.interaction_route='human' AND t.remote_parent_ref IS NULL AND t.memory_audience=''
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
      AND t.rewind_pending_id IS NULL AND t.transfer_pending_id IS NULL
      AND NOT ${sql.literal(STARTED_BY_BOT)} ${rowLock(sql)}`;

    if (!thread.length) return yield* Effect.fail(new Invalid(PLUGIN_PROPOSAL_TURN_REQUIRED));

    const directInput = isSqlite(sql)
      ? sql`json_type(u.input,'$.humanAuthored')='true'`
      : sql`u.input->'humanAuthored' = 'true'::jsonb`;

    const turn = yield* sql`SELECT u.id FROM turns u WHERE u.id=${source.turnId} AND u.thread_id=${source.threadId}
      AND u.status='running' AND u.rewind_id IS NULL AND u.trigger='user' AND u.author_user_id=${owner}
      AND u.linked_call_id IS NULL AND ${directInput}
      AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND s.status IN ('accepted','delivered')
        AND (s.author_user_id IS DISTINCT FROM ${owner} OR s.background_note))
      ${rowLock(sql)}`;

    if (!turn.length) return yield* Effect.fail(new Invalid(PLUGIN_PROPOSAL_TURN_REQUIRED));
  });
}
