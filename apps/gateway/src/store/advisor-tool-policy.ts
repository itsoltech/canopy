import { isSqlite } from "./storage-sql.ts";
import type { SqlClient } from "effect/sql";
import type { TurnRow } from "./rows.ts";

export function isAdvisorReportOnly(turn: TurnRow | undefined): boolean {
  return (
    turn?.trigger === "advisor_review" &&
    (turn.permission_mode === "READ_ONLY" ||
      turn.input.advisorReportOnly === true ||
      Boolean(turn.input.advisorReviewItemId && !turn.input.advisorReview))
  );
}

/** The legacy item-id StartTurn also runs in Read only. The caller aliases the turn as u. */
export function advisorReportOnlyWhere(sql: SqlClient.SqlClient) {
  return sql`(u.trigger='advisor_review' AND (
    u.permission_mode='READ_ONLY' OR ${isSqlite(sql) ? sql`json_type(u.input,'$.advisorReportOnly') IS 'true'` : sql`u.input @> '{"advisorReportOnly":true}'::jsonb`} OR (
      coalesce(u.input->>'advisorReviewItemId','')<>'' AND u.input->>'advisorReview' IS NULL
    )
  ))`;
}
