import { InteractionKind, type ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import type { JsonObject } from "@canopy/domain";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid } from "../../store/errors.ts";
import { isUuid } from "../../store/uuid.ts";
import { botHasFullAccess } from "../approval-admission.ts";
import { databaseNow, isSqlite, rowLock } from "../storage.ts";
import type { BotTurn, StoredCall } from "../types.ts";
import type { ToolContext } from "./shared.ts";

export function oneTimePermissionDecision(args: JsonObject): boolean {
  return (
    Predicate.isBoolean(args["allow"]) &&
    (args["allow_for_session"] === undefined || args["allow_for_session"] === false) &&
    (args["cancelled"] === undefined || args["cancelled"] === false) &&
    args["answers"] === undefined
  );
}

/** The initial turn's call identifies its author even if other bots later steer or watch this turn. */
export async function canDecidePermission(
  c: ToolContext,
  interaction: ui.Interaction,
  phase: "prepare" | "local-action",
): Promise<boolean> {
  if (!oneTimePermissionDecision(c.args) || interaction.kind !== InteractionKind.PERMISSION) return false;

  const thread = c.host.redirect("thread", c.string("thread_id"));

  if (splitId(thread).node) return phase === "prepare" && c.host.linkedAgents.canDecidePermission(c.turn, c.call);

  if (!isUuid(thread) || !isUuid(interaction.requestId)) return false;

  return c.host.actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql`SELECT 1 FROM interaction_requests q
      JOIN threads th ON th.id=q.thread_id AND th.owner_user_id=${c.host.userId}
      JOIN turns u ON u.id=q.turn_id AND u.thread_id=th.id AND u.trigger='bot'
      JOIN bot_tool_calls origin ON origin.id=u.bot_call_id JOIN bot_turns source ON source.id=origin.turn_id
      JOIN bots b ON b.id=source.bot_id AND b.owner_user_id=th.owner_user_id
      WHERE q.id=${interaction.requestId} AND th.id=${thread} AND q.kind='permission' AND q.status='pending'
        AND th.deleted_at IS NULL AND th.moved_to IS NULL AND th.archived_at IS NULL
        AND q.question_call_id IS NULL AND (q.request -> 'questions') IS NULL
        AND (q.expires_at IS NULL OR q.expires_at>${databaseNow(sql)})
        AND th.rewind_pending_id IS NULL AND u.rewind_id IS NULL AND u.status IN ('running','queued') AND b.id=${c.turn.bot_id}
        AND b.deleted_at IS NULL AND b.moved_to IS NULL AND b.archived_at IS NULL
        ${phase === "local-action" ? rowLock(sql, sql`FOR UPDATE OF th, u, q`) : sql``}`,
    ).pipe(Effect.map((rows) => rows.length > 0)),
  );
}

/** Null means a matching planned call without a card. False also covers a missing or changed call. */
export function savedInteractionApproval(turn: BotTurn, call: StoredCall) {
  const args = JSON.stringify(call.arguments);

  return SqlClient.SqlClient.use(
    (sql) => sql<{ approved: boolean | null }>`SELECT CASE WHEN a.id IS NOT NULL THEN
        a.turn_id=t.id AND a.bot_id=t.bot_id AND a.kind='approval' AND a.status='approved'
        AND a.answered_at IS NOT NULL AND a.allowed_by_rule IS NULL END AS approved
      FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id LEFT JOIN bot_approvals a ON a.id=c.id
      WHERE c.id=${call.id} AND t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND c.tool->>'source'='platform'
        AND c.tool->>'name'='answer_interaction'
        AND ${isSqlite(sql) ? sql`canopy_json_equal(c.arguments,${args})` : sql`c.arguments=${args}::jsonb`}`,
  ).pipe(Effect.map(([row]) => (row?.approved === null ? null : Boolean(row?.approved))));
}

/** Runs in the fenced bot action transaction. A saved decision always governs its planned call. */
export async function requirePermissionAuthority(c: ToolContext, interaction: ui.Interaction): Promise<void> {
  const approved = await c.host.actions.run(savedInteractionApproval(c.turn, c.call));

  const fullAccess =
    approved === null &&
    (await c.host.actions.run(SqlClient.SqlClient.use((sql) => botHasFullAccess(sql, c.host.userId, c.turn.bot_id))));

  if (!(approved ?? (fullAccess || (await canDecidePermission(c, interaction, "local-action")))))
    throw new Invalid("This answer needs approval. Request it again for a new decision.");
}
