import { InteractionKind, type ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { advisorReportOnlyWhere } from "./advisor-tool-policy.ts";
import { delegationStopped } from "./delegation-stop.ts";
import { Invalid } from "./errors.ts";
import type { InteractionAnswerer } from "./interactions-store.ts";
import type { InteractionRow } from "./rows.ts";

export const SSH_SHELL = "ssh_shell";

export function isSshPermission(request: Pick<ui.Interaction, "kind" | "toolName">) {
  return request.kind === InteractionKind.PERMISSION && request.toolName === SSH_SHELL;
}

export function storedSshPermission(row: InteractionRow) {
  return row.kind === "permission" && row.tool_name === SSH_SHELL;
}

export class SshPermissionConflict extends Invalid {
  constructor() {
    super("SSH permission ID already used.");
  }
}

/** Recheck the live turn under the thread lock, also when the owner answers. */
export function sshPermissionExpired(sql: SqlClient.SqlClient, row: InteractionRow) {
  if (!row.turn_id || !row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) return Effect.succeed(true);

  // The prompt may beat turnStarted ingestion. Only the worker's dispatched start can bridge that gap.
  return sql`SELECT 1 FROM threads t JOIN turns u ON u.thread_id=t.id
    WHERE t.id=${row.thread_id} AND u.id=${row.turn_id} AND u.rewind_id IS NULL
      AND (u.status='running' OR (u.status='queued' AND EXISTS (
        SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id AND c.turn_id=u.id AND c.worker_id=t.worker_id
          AND c.kind='startTurn' AND c.status IN ('delivered','completed'))
        AND NOT EXISTS (SELECT 1 FROM turns active WHERE active.thread_id=t.id AND active.status='running')))
      AND coalesce(nullif(u.permission_mode,''),nullif(t.settings->>'permissionMode',''),'ASK') IN ('ASK','ACCEPT_EDITS')
      AND NOT ${advisorReportOnlyWhere(sql)}
      AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.moved_to IS NULL AND t.rewind_pending_id IS NULL
      AND NOT ${delegationStopped(sql, sql`t.id`, sql`u.id`)}`.pipe(Effect.map((rows) => !rows.length));
}

export function validateSshAnswer(row: InteractionRow, by: InteractionAnswerer, answer: ui.AnswerInteractionRequest) {
  if (
    !("userId" in by) ||
    by.ownerDecision !== "authenticated" ||
    by.bot ||
    by.turnPermission ||
    by.ownerCardId ||
    answer.botThreadAccess ||
    row.routed_to !== "human"
  )
    return Effect.fail(
      new Invalid("Only the owner can answer this SSH request. Open the thread on the computer that hosts it."),
    );

  if (answer.allowForSession || answer.answerJson || (answer.cancelled && answer.allow))
    return Effect.fail(new Invalid("SSH requires a separate decision for each action. Choose Allow once or Deny."));

  return Effect.void;
}
