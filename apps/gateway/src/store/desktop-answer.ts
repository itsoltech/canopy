import { AgentTool, type ui } from "@canopy/contracts";
import { objectOf } from "@canopy/domain/json";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { delegationStopped } from "./delegation-stop.ts";
import { desktopBackgroundPrompt } from "./desktop-background.ts";
import { DESKTOP_BACKGROUND_PERMISSION, desktopScopeAllowed, ownerDesktopPermission } from "./desktop-consent.ts";
import { DESKTOP_ELEVATION_PERMISSION, desktopElevation } from "./desktop-elevation.ts";
import { Invalid } from "./errors.ts";
import type { InteractionAnswerer } from "./interactions-store.ts";
import type { InteractionRow } from "./rows.ts";

// Build the owner-facing description from the same validated target as the automation request.
// Never display arbitrary worker text or the value being typed on a bot card.
export function desktopCardDescription(current: InteractionRow) {
  const request = objectOf(current.request);
  const input = objectOf(request["input"]);

  try {
    const prompt =
      current.tool_name === DESKTOP_BACKGROUND_PERMISSION
        ? desktopBackgroundPrompt(input)
        : desktopElevation({ tool: AgentTool.DESKTOP, name: "desktop_request_elevated_input" }, input);

    if (prompt && "description" in prompt && prompt.description === request["description"]) return prompt.description;
  } catch {
    // An incomplete or older request can be declined but not approved here.
  }

  return undefined;
}

function projectedThread(sql: SqlClient.SqlClient, current: InteractionRow, owner: string) {
  return sql`SELECT 1 FROM threads t JOIN turns u ON u.thread_id=t.id
    WHERE t.id=${current.thread_id} AND t.owner_user_id=${owner} AND u.id=${current.turn_id}
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.rewind_pending_id IS NULL
      AND u.rewind_id IS NULL AND u.status IN ('queued','running','waiting') AND NOT ${delegationStopped(sql, sql`t.id`, sql`u.id`)}
      AND (EXISTS (SELECT 1 FROM bot_started_threads s JOIN bots b ON b.id=s.bot_id
        WHERE t.remote_parent_ref IS NULL AND s.thread_id=t.id AND b.owner_user_id=t.owner_user_id
          AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL)
      OR EXISTS (SELECT 1 FROM computer_agent_calls c WHERE c.owner_user_id=t.owner_user_id
        AND c.direction='incoming' AND c.target_kind='thread' AND c.target_id=t.id AND c.actor_kind='bot'
        AND c.operation='spawn' AND c.parent_link AND NOT c.detached
        AND t.remote_parent_kind='bot' AND NOT t.remote_parent_detached
        AND t.remote_parent_ref=CAST(c.actor_id AS text)||'~'||substr(c.peer_node_id,1,16)
        AND EXISTS (SELECT 1 FROM computer_peers p WHERE p.owner_user_id=c.owner_user_id AND p.node_id=c.peer_node_id)))`;
}

export function validateDesktopAnswer(
  sql: SqlClient.SqlClient,
  current: InteractionRow,
  by: InteractionAnswerer,
  answer: ui.AnswerInteractionRequest,
) {
  return Effect.gen(function* () {
    if (
      answer.desktopInputScope &&
      (current.tool_name !== DESKTOP_ELEVATION_PERMISSION ||
        current.kind !== "permission" ||
        !current.turn_id ||
        !answer.allow ||
        answer.cancelled ||
        !desktopScopeAllowed(answer.desktopInputScope))
    )
      return yield* Effect.fail(new Invalid("Invalid desktop access scope. Choose Allow once or Deny."));

    if (!ownerDesktopPermission(current.tool_name)) return;

    const denied = new Invalid("Only the owner can answer this request. Open the thread in Canopy.");

    if (!("userId" in by) || by.bot) return yield* Effect.fail(denied);

    if (answer.botThreadAccess) {
      // ownerCardId is set only by AnswerBotApproval, never by the client or answer_interaction.
      if (
        by.ownerCardId !== current.id ||
        current.kind !== "permission" ||
        current.routed_to !== "human" ||
        answer.desktopInputScope ||
        answer.cancelled ||
        answer.answerJson
      )
        return yield* Effect.fail(denied);

      if (!(yield* projectedThread(sql, current, by.userId)).length)
        return yield* Effect.fail(
          new Invalid("This request is no longer available in bot chat. Open the thread to review it."),
        );

      if (answer.allow && !desktopCardDescription(current))
        return yield* Effect.fail(
          new Invalid("Canopy couldn’t read the request details. Open the thread to review it."),
        );
    } else if (!(by.ownerDecision || (by.turnPermission && !answer.desktopInputScope))) {
      return yield* Effect.fail(denied);
    }

    if (answer.allowForSession)
      return yield* Effect.fail(new Invalid("Session access is unavailable. Choose a desktop access option."));
  });
}
