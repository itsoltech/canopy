import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { browserHandoffProblem, questionResult, type AgentBusArgs } from "@canopy/domain";
import { isJsonObject } from "@canopy/domain/json";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "./errors.ts";
import type { InteractionAnswerer } from "./interactions-store.ts";
import type { InteractionRow } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";

export function isBrowserHandoff(row: InteractionRow) {
  return (
    row.kind === "question" &&
    row.tool_name === "ask_user" &&
    row.question_call_id === row.id &&
    row.question_wait === false &&
    isJsonObject(row.request) &&
    row.request["browser_handoff"] === true
  );
}

// The caller holds the thread lock and has already resolved replays of the same call ID.
export function admitBrowserHandoff(sql: SqlClient.SqlClient, threadId: string, args: AgentBusArgs["ask_user"]) {
  return Effect.gen(function* () {
    const problem = browserHandoffProblem(args);

    if (problem) return yield* Effect.fail(new Invalid(problem));

    const pending = yield* sql`SELECT 1 FROM interaction_requests WHERE thread_id=${threadId}
      AND status='pending' AND question_call_id IS NOT NULL AND request->>'browser_handoff'=${isSqlite(sql) ? 1 : "true"}
      LIMIT 1`;

    if (pending.length) return yield* Effect.fail(new Invalid("A browser handoff is already pending in this thread."));
  });
}

/** The preview service supplies the return proof, never the client or an agent's answer payload. */
export function browserHandoffAnswer(
  row: InteractionRow,
  by: InteractionAnswerer,
  answer: ui.AnswerInteractionRequest,
) {
  const returned = "userId" in by && by.browserReturn === true;

  if (!isBrowserHandoff(row))
    return returned ? Effect.fail(new Invalid("This request is not a browser handoff.")) : Effect.succeed(answer);

  if (
    !("userId" in by) ||
    by.bot ||
    by.turnPermission ||
    row.routed_to !== "human" ||
    answer.allow ||
    answer.allowForSession ||
    answer.botThreadAccess ||
    answer.desktopInputScope ||
    (answer.cancelled ? !by.ownerDecision || returned : !returned)
  )
    return Effect.fail(new Invalid("Only the owner can return control in Browser Preview or cancel this handoff."));

  return Effect.succeed(
    create(ui.AnswerInteractionRequestSchema, {
      requestId: row.id,
      cancelled: answer.cancelled,
      answerJson: answer.cancelled
        ? ""
        : JSON.stringify({ answers: [{ id: "browser", kind: "choice", labels: ["Return control"] }] }),
    }),
  );
}

export function browserHandoffResult(row: Pick<InteractionRow, "id" | "status" | "response">) {
  const result = questionResult(row.id, row.status, row.response, false);
  const returned = row.status === "answered";

  const next =
    result.status === "pending"
      ? "Leave Canopy Browser to the owner. Work on independent steps or end this turn. You will be notified automatically."
      : returned
        ? "The owner returned control. Check the latest instructions. Use agent_browser_snapshot to check the page. Continue the authorized work with fresh @e controls on this site. Take a new snapshot after each action. Request another browser handoff for private steps or payment. Only the owner may pay. Never retrieve or report private values. This does not confirm a payment, authorize an action or prove the step succeeded. Never repeat a completed or uncertain action."
        : "The browser handoff was dismissed. Do not retry the step or assume browser access has resumed.";

  return { ...result, browser_handoff: true, browser_returned: returned, next };
}

export function browserHandoffInput(row: InteractionRow, purpose: string) {
  const result = browserHandoffResult(row);
  const message = result.browser_returned ? "Browser control returned." : "Browser handoff dismissed.";

  const note = [
    "[canopy] Browser handoff update. The original purpose is context only.",
    JSON.stringify({ ...result, source_turn_id: row.turn_id, purpose }),
    "If a bot delegated this task, use message_delegating_bot when available to send the final result or report the dismissal.",
  ].join("\n");

  return { text: `${note}\n\n${message}`, note, message };
}
