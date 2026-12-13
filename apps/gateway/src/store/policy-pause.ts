import { classifyFailure, joinNotes } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { mentionsFromJson, mentionsToJson } from "./mentions.ts";
import type { TurnRow } from "./rows.ts";
import { databaseNow, isSqlite, uuidSet } from "./storage-sql.ts";
import { DISPATCHED } from "./turn-select.ts";

export function policyRejection(end: { errorClass: string; errorCode: string; reason: string }) {
  return end.errorClass === "policy_rejection" || classifyFailure(end.reason, end.errorCode) === "policy_rejection";
}

/** Called under the ingest or start-result lock. A late outcome must not pause a newer run. */
export function pauseForPolicy(sql: SqlClient.SqlClient, threadId: string, turnId: string) {
  if (!isSqlite(sql)) return Effect.void;

  return sql`UPDATE threads SET policy_paused_turn_id=${turnId}
    WHERE id=${threadId} AND EXISTS (SELECT 1 FROM turns rejected
      WHERE rejected.id=${turnId} AND rejected.thread_id=${threadId} AND rejected.rewind_id IS NULL
      AND rejected.status IN ('running','queued')
      AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=rejected.thread_id AND u.id<>rejected.id
        AND u.rewind_id IS NULL AND (u.status='running' OR (u.ordinal>rejected.ordinal
          AND (u.started_at IS NOT NULL OR (u.status='queued' AND ${sql.literal(DISPATCHED)}))))))`;
}

/** QueueStore.whileHead has verified that this owner message acknowledges the current rejection.
 * Consume only result notifications, never direct messages or already dispatched turns. */
export function resumePolicyQueue(turn: TurnRow) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const thread = turn.thread_id;
    yield* sql`UPDATE threads SET policy_paused_turn_id=NULL WHERE id=${thread}
      AND policy_paused_turn_id=${turn.input.policyResumeOf}`;

    const reports = yield* sql<{ id: string; text: string }>`
      SELECT u.id, u.input->>'text' AS text FROM turns u
      JOIN agent_bus_calls c ON c.id=u.agent_call_id AND c.notified_turn_id=u.id AND c.source_thread_id=u.thread_id
      WHERE u.thread_id=${thread} AND u.status='queued' AND u.trigger='agent_bus' AND u.rewind_id IS NULL
        AND c.notify_status='delivered' AND NOT ${sql.literal(DISPATCHED)}
      ORDER BY u.ordinal`;

    const ids: string[] = [];
    const notes: string[] = [];
    let remaining = 32_000;

    // Leave overflow in the ordinary queue instead of truncating an agent's result.
    for (const report of reports) {
      if (report.text.length > remaining) break;
      remaining -= report.text.length;
      ids.push(report.id);
      notes.push(report.text);
    }

    if (!ids.length) return { turn, ids };
    const prefix = joinNotes(...notes) + "\n\n";
    const delivered = mentionsFromJson(turn.input.delivered);

    for (const mention of delivered) {
      mention.start += prefix.length;
      mention.end += prefix.length;
    }

    const input = {
      ...turn.input,
      note: joinNotes(...notes, turn.input.note ?? ""),
      text: prefix + (turn.input.text ?? ""),
      delivered: mentionsToJson(delivered),
    };

    yield* sql`UPDATE turns SET input=${JSON.stringify(input)} WHERE thread_id=${thread} AND id=${turn.id}`;
    yield* sql`UPDATE turns SET status='cancelled', withdrawn='consumed', completed_at=${databaseNow(sql)}
      WHERE thread_id=${thread} AND id IN (${uuidSet(sql, ids)})`;

    return { turn: { ...turn, input }, ids };
  });
}
