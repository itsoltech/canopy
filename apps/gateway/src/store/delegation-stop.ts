import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";

/** Stop is effective for gateway tools at commit, even before an offline worker acknowledges the interrupt. */
export function delegationStopped(sql: SqlClient.SqlClient, thread: Statement.Fragment, turn: Statement.Fragment) {
  return sql`(EXISTS (SELECT 1 FROM worker_commands stop JOIN bot_tool_calls receipt ON receipt.id=stop.id
    WHERE stop.turn_id=${turn} AND stop.thread_id=${thread} AND stop.kind='interruptTurn'
      AND receipt.tool->>'source'='platform' AND receipt.tool->>'name'='cancel_delegation'
      AND receipt.status='completed' AND receipt.result->>'status'='interrupt_requested')
    OR EXISTS (SELECT 1 FROM interaction_requests stopped
      WHERE stopped.thread_id=${thread} AND stopped.turn_id=${turn} AND stopped.status='cancelled'
        AND stopped.answer_delivery='cancelled' AND stopped.response IS NULL))`;
}

export function isStoppedDelegation(thread: string, turn: string) {
  return SqlClient.SqlClient.use((sql) =>
    sql`SELECT 1 WHERE ${delegationStopped(sql, sql`${thread}`, sql`${turn}`)}`.pipe(
      Effect.map((rows) => rows.length > 0),
    ),
  );
}
