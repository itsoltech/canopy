import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { Invalid } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";
import { connectorPlan, needsEndpointApproval } from "./connector-request.ts";
import { deletionScope } from "./deletion-scope.ts";
import { deletionTarget, requestedConnector } from "./owner-command.ts";
import type { BotTurn, StoredCall } from "./types.ts";

export function reviewsOwnerCommand(call: StoredCall) {
  return call.tool.source === "platform" && (call.tool.name === "delete_thread" || call.tool.name === "add_connector");
}

/** Authority comes only from the original owner message. Later steering, quoted text and delegated work
 * cannot authorize a second call. The action and the completed receipt commit together. */
function commandContext(sql: SqlClient.SqlClient, turn: BotTurn, call: StoredCall) {
  return sql<{
    owner_user_id: string;
    policy: string;
    input: string;
    direct: boolean;
    newer: boolean;
    repeated: boolean;
  }>`
    SELECT b.owner_user_id, b.configuration->>'approvalPolicy' AS policy, t.input,
      EXISTS(SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND ${ownerBotInput(sql)}
        AND m.text=t.input AND CAST(m.quotes AS TEXT)='[]' AND CAST(m.attachments AS TEXT)='[]') AS direct,
      EXISTS(SELECT 1 FROM bot_messages m JOIN bot_messages newer ON newer.bot_id=m.bot_id AND newer.seq>m.seq
        WHERE m.turn_id=t.id AND ${ownerBotInput(sql)}
          AND newer.sender_id='user' AND newer.kind='message' AND newer.recipient_id=CAST(t.bot_id AS TEXT)
          AND NOT EXISTS (SELECT 1 FROM bot_approvals a WHERE a.id=${call.id} AND a.turn_id=t.id
            AND a.status='approved' AND a.answered_at>newer.created_at)) AS newer,
      EXISTS(SELECT 1 FROM bot_tool_calls c WHERE c.turn_id=t.id AND c.id<>${call.id}
        AND c.tool->>'source'='platform' AND c.tool->>'name'=${call.tool.name}
        AND (c.status='completed' OR EXISTS (SELECT 1 FROM bot_approvals a WHERE a.id=c.id))) AS repeated
    FROM bots b JOIN bot_turns t ON t.bot_id=b.id WHERE t.id=${turn.id} AND b.id=${turn.bot_id}
      AND b.deleted_at IS NULL AND b.moved_to IS NULL AND b.archived_at IS NULL`;
}

function matchesThread(sql: SqlClient.SqlClient, owner: string, input: string, root: { id: string; title: string }) {
  return Effect.gen(function* () {
    const target = deletionTarget(input);

    if (!target) return false;

    if (target.id) {
      if (target.id !== root.id)
        return yield* Effect.fail(new Invalid("The requested thread ID differs. Check the original request."));

      return true;
    }

    if (root.title.normalize("NFC").toLowerCase() !== target.title)
      return yield* Effect.fail(
        new Invalid("The selected thread has a different title. Check the original request and use list_threads."),
      );

    // SQLite's lower() folds ASCII only. The owner may have a second matching
    // title outside this bot's scope. Never expose the other thread's details.
    const others = yield* sql<{ title: string }>`SELECT title FROM threads WHERE owner_user_id=${owner}
      AND id<>${root.id} AND deleted_at IS NULL AND moved_to IS NULL`;

    if (others.some((t) => t.title.normalize("NFC").toLowerCase() === target.title))
      return yield* Effect.fail(
        new Invalid(
          "The title is ambiguous. Use list_threads and ask the owner to choose a thread before deleting anything.",
        ),
      );

    return true;
  });
}

/** Shared by the approval preview and final admission inside the write transaction. */
export function reviewOwnerAction(sql: SqlClient.SqlClient, turn: BotTurn, call: StoredCall) {
  return Effect.gen(function* () {
    const [context] = yield* commandContext(sql, turn, call);

    if (!context || context.input !== turn.input)
      return yield* Effect.fail(new Invalid("The request changed. Submit a new request."));

    const { policy, input, direct, newer, repeated } = context;

    if (newer)
      return yield* Effect.fail(
        new Invalid(
          "A newer owner message arrived. This action was skipped. Check the latest request before continuing.",
        ),
      );

    const full = policy === "full_access";
    const eligible = Boolean(direct) && !newer && !repeated && (policy === "safe" || policy === "full_auto");

    if (call.tool.name === "add_connector") {
      const explicit = eligible && requestedConnector(input, connectorPlan(call.arguments));

      return { allowed: explicit || (full && !needsEndpointApproval(input, call.arguments)) };
    }

    const raw = call.arguments["thread_id"];

    if (!Predicate.isString(raw) || !isUuid(raw))
      return yield* Effect.fail(new Invalid("Use the exact local thread ID from list_threads."));
    const id = raw.toLowerCase();
    const scope = yield* deletionScope(sql, turn.bot_id, id);

    if (!scope || scope.fingerprint !== call.tool.deletionScope)
      return yield* Effect.fail(
        new Invalid(
          "The thread or its related work changed. Review the current scope before requesting deletion again.",
        ),
      );

    const match = direct && (yield* matchesThread(sql, context.owner_user_id, input, scope.root));
    const title = scope.root.title.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").slice(0, 200);

    const prompt = [
      `Needs approval · Delete “${title}” permanently`,
      id,
      ...scope.consequences,
      "You can’t undo this action.",
    ].join("\n");

    return {
      allowed: (full || (eligible && match)) && (!match || !scope.consequences.length),
      prompt,
    };
  });
}
