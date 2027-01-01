import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { isBrowserHandoff } from "../store/browser-handoff.ts";
import { delegationStopped } from "../store/delegation-stop.ts";
import { Invalid } from "../store/errors.ts";
import { interactionRows } from "../store/interaction-record.ts";
import { writeInteractionTimeline } from "../store/interaction-timeline.ts";
import type { InteractionRow } from "../store/rows.ts";
import { DISPATCHED } from "../store/turn-select.ts";
import { toInteraction } from "../store/ui-mappers.ts";
import { isUuid } from "../store/uuid.ts";
import { resetPrivateMessageFloor } from "./reset-conversation-scope.ts";
import { vaultSessionTurn } from "./vault-continuation.ts";
import { browserHandoffKey, browserReturnCall, browserReturnReceipt } from "./browser-handoff-receipt.ts";
import { requiredString } from "./json.ts";
import { privateThreadInputs } from "./private-thread-report.ts";
import { projectInBotScope, readBotProjectIds } from "./project-scope.ts";
import { canReportBotTurn } from "./report-origin.ts";
import { databaseNow, rowLock } from "./storage.ts";
import type { BotTurn, StoredCall } from "./types.ts";

export type DelegationStopResult = {
  status: "cancelled" | "interrupt_requested";
  handoff_cancelled: boolean;
};

const unavailable = () => new Invalid("No matching active private delegation. Check the original delegation receipt.");

interface Delegation {
  call_id: string;
  source_id: string;
  title: string;
  original: string;
  project_id: string | null;
  worker_id: string;
}

/** The owner must have initiated both calls in this same private bot chat. A delivered watch is
 * still the route for a pending question, even after the asking turn has finished. */
function originalDelegation(sql: SqlClient.SqlClient, owner: string, bot: string, thread: string, root: string) {
  return sql<Delegation>`SELECT c.id AS call_id,t.id AS source_id,th.title,m.text AS original,th.project_id,th.worker_id
    FROM threads th JOIN bot_started_threads d ON d.thread_id=th.id AND d.bot_id=${bot}
    JOIN turns u ON u.thread_id=th.id AND u.id=${root} AND u.trigger='bot' AND u.rewind_id IS NULL
    JOIN bot_thread_watches w ON w.bot_id=d.bot_id AND w.target_thread_id=th.id
      AND w.target_turn_id=u.id AND w.call_id=u.bot_call_id AND w.target_steer_id IS NULL
    JOIN bot_tool_calls c ON c.id=w.call_id
    JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=d.bot_id JOIN bot_messages m ON m.turn_id=t.id
    WHERE th.id=${thread} AND th.owner_user_id=${owner} AND th.memory_audience='' AND th.worker_id IS NOT NULL
      AND th.deleted_at IS NULL AND th.archived_at IS NULL AND th.moved_to IS NULL AND th.rewind_pending_id IS NULL
      AND c.status='completed' AND c.tool->>'source'='platform' AND (
        (c.tool->>'name'='start_thread' AND CAST(c.id AS TEXT)=th.creation_request_id)
        OR (c.tool->>'name'='send_message' AND c.result->>'delivery'='queue'
          AND c.arguments->>'thread_id'=CAST(th.id AS TEXT)))
      AND c.result->>'thread_id'=CAST(th.id AS TEXT) AND c.result->>'turn_id'=CAST(u.id AS TEXT)
      AND coalesce(c.tool->>'returnAuthority','')<>'owner' AND coalesce(c.result->>'completion','')<>'unavailable'
      AND m.message_key='input' AND ${resetPrivateMessageFloor(sql, bot)}
      AND ((${ownerBotInput(sql)}) OR (c.tool->>'name'='start_thread' AND c.arguments->>'vault_grant_id' IS NOT NULL
        AND ${vaultSessionTurn(sql)}))
    ${rowLock(sql, sql`FOR UPDATE OF th`)}`;
}

function ownerCommand(sql: SqlClient.SqlClient, turn: BotTurn, call: StoredCall, source: string) {
  return sql<{ text: string; policy: string; approved: boolean | null }>`
    SELECT latest.text, b.configuration->>'approvalPolicy' AS policy,
      CASE WHEN a.id IS NOT NULL THEN a.kind='approval' AND a.status='approved'
        AND a.answered_at IS NOT NULL AND a.allowed_by_rule IS NULL END AS approved
    FROM bot_turns t JOIN bots b ON b.id=t.bot_id JOIN bot_messages m ON m.turn_id=t.id
    JOIN bot_tool_calls c ON c.turn_id=t.id AND c.id=${call.id}
    JOIN bot_messages start ON start.bot_id=t.bot_id AND start.turn_id=${source} AND start.message_key='input'
    JOIN bot_messages latest ON latest.bot_id=t.bot_id AND latest.turn_id=t.id AND latest.seq>start.seq
    LEFT JOIN bot_approvals a ON a.id=c.id AND a.turn_id=t.id AND a.bot_id=t.bot_id
    WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND ${ownerBotInput(sql)}
      AND c.tool->>'name'='cancel_delegation' AND c.tool->>'source'='platform'
      AND c.arguments->>'thread_id'=${requiredString(call.arguments, "thread_id")}
      AND c.arguments->>'turn_id'=${requiredString(call.arguments, "turn_id")}
      AND latest.sender_id='user' AND latest.kind='message' AND latest.recipient_id=m.recipient_id
      AND latest.exchange_id IS NULL AND CAST(latest.quotes AS TEXT)='[]' AND CAST(latest.attachments AS TEXT)='[]'
      AND ((latest.id=m.id AND latest.text=t.input) OR EXISTS (
        SELECT 1 FROM bot_turns steer WHERE steer.steer_target_id=t.id AND steer.bot_id=t.bot_id
          AND latest.message_key='steer:'||steer.id AND steer.status='completed' AND steer.input=latest.text))
      AND NOT EXISTS (SELECT 1 FROM bot_messages newer WHERE newer.bot_id=t.bot_id AND newer.seq>latest.seq
        AND newer.sender_id='user' AND newer.kind='message' AND newer.recipient_id=m.recipient_id)
      AND NOT EXISTS (SELECT 1 FROM bot_tool_calls other WHERE other.turn_id=t.id AND other.id<>c.id
        AND other.tool->>'name'='cancel_delegation' AND other.status='completed'
        AND other.result->>'status' IN ('cancelled','interrupt_requested'))`;
}

const normalized = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/ +/gu, " ");

/** Match the whole owner command. "Don't cancel" can withdraw a cancellation order,
 * but cannot authorize stopping an unrelated task. */
function directStop(
  input: string,
  original: string,
  thread: string,
  title: string,
  others: readonly { id: string; title: string }[],
): boolean | undefined {
  if (input.length > 2400 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input)) return false;

  const text = normalized(input)
    .replace(/^(?:proszę|please),? /u, "")
    .replace(/[.!]+$/u, "");

  const single = others.length === 0;

  if (/^(?:jednak |actually,? )?(?:nie anuluj|don't cancel|do not cancel)$/u.test(text)) {
    if (!/^(?:(?:proszę|please),? )?(?:anuluj|odwołaj|cancel) /u.test(normalized(original))) return;

    return single;
  }

  if (
    /^(?:jednak |actually,? )?(?:nie rób tego|nie kontynuuj|nie rób już tego|never mind|nevermind|don't do it|do not proceed)$/u.test(
      text,
    )
  )
    return single;

  const command =
    /^(?:jednak nie, |jednak |actually,? )?(?:stop|cancel|interrupt|przerwij|anuluj|zatrzymaj|odwołaj)(?: (.*))?$/u.exec(
      text,
    );

  if (!command) return;
  const target = command[1] ?? "";

  if (
    !target ||
    /^(?:(?:to |ten |tę )?(?:zadanie|wątek|pracę|zlecenie)|to|it|this|(?:this |the )?(?:task|job|delegation|thread|work))$/u.test(
      target,
    )
  )
    return single;

  // A separate keep-running clause must refer to a different known delegation.
  const keep = /[.!] (?:([\p{L}\p{N} -]+) niech pracuj(?:e|ą) dalej|keep ([\p{L}\p{N} -]+) running)$/u.exec(target);
  const subject = keep ? target.slice(0, keep.index) : target;

  if (keep) {
    const other = keep[1] ?? keep[2]!;

    if (normalized(title).startsWith(other)) return;

    if (!others.some((o) => normalized(o.title).startsWith(other))) return false;
  }

  const named =
    /^(?:(?:pracę nad [\p{L} -]+|(?:to |ten )?(?:zadanie|wątek|zlecenie)|(?:the )?(?:task|job|thread)) )?[„"“]([^"”]+)["”]$/u.exec(
      subject,
    )?.[1] ?? subject;

  const name = normalized(title);

  if (named === thread) return !others.some((other) => other.id === thread);

  if (named !== name && (isUuid(named) || others.some((other) => normalized(other.title) === named))) return;

  if (!name || named !== name) return false;

  return !others.some((other) => normalized(other.title) === name);
}

function activeTarget(sql: SqlClient.SqlClient, bot: string, thread: string, root: string, origin: string) {
  const privateInputs = (id: string) => sql`${privateThreadInputs(sql, sql`${thread}`, sql`${id}`, sql`${bot}`)}
    AND ${canReportBotTurn(sql, sql`${thread}`, sql`${id}`, { requireSingleOrigin: true, browserReturnTo: bot, reportDismissal: true })}`;

  return Effect.gen(function* () {
    const rows = yield* sql<{
      id: string;
      status: string;
      dispatched: boolean;
    }>`SELECT u.id,u.status,${sql.literal(DISPATCHED)} AS dispatched
      FROM turns u WHERE u.thread_id=${thread} AND u.rewind_id IS NULL AND u.withdrawn IS NULL
      AND (u.id=${root} OR (u.trigger='agent_bus' AND (
        ${browserReturnCall(sql, sql`${bot}`, sql`u`, true)}=${origin}
        OR EXISTS (SELECT 1 ${browserReturnReceipt(sql, sql`${bot}`, true)}
          AND sent.call_id=${origin} AND handoff.thread_id=u.thread_id AND handoff.id=u.agent_call_id
          AND EXISTS (SELECT 1 FROM turn_steers s WHERE s.id=handoff.answer_steer_id
            AND s.thread_id=u.thread_id AND s.agent_call_id=handoff.id AND s.status='queued' AND s.queued_turn_id=u.id))
      )))
      AND (u.status IN ('queued','running') OR (u.status IN ('completed','interrupted','failed') AND EXISTS (
        SELECT 1 FROM interaction_requests q LEFT JOIN turn_steers s ON s.id=q.answer_steer_id
        WHERE q.thread_id=u.thread_id AND q.turn_id=u.id AND q.question_call_id=q.id
          AND (q.status='pending' OR q.answer_delivery='pending' OR s.status IN ('pending','accepted','dropped')))))
      AND NOT ${delegationStopped(sql, sql`u.thread_id`, sql`u.id`)}
      LIMIT 2`;

    const [active] = rows;

    if (!active || rows.length !== 1) return yield* Effect.fail(unavailable());

    for (const id of new Set([root, active.id])) {
      const owned = yield* sql`SELECT 1 WHERE ${privateInputs(id)}`;

      if (!owned.length) return yield* Effect.fail(unavailable());
    }

    return active;
  });
}

/** Re-evaluate the preview in the transaction holding the bot and thread locks. */
export function cancelTarget(owner: string, turn: BotTurn, call: StoredCall, execute: boolean) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threadId = requiredString(call.arguments, "thread_id");
    const root = requiredString(call.arguments, "turn_id");
    const bot = turn.bot_id;

    if (!isUuid(threadId) || !isUuid(root)) return yield* Effect.fail(unavailable());
    const scope = yield* readBotProjectIds(sql, owner, bot, execute);
    const [start] = yield* originalDelegation(sql, owner, bot, threadId, root);

    if (!start || !projectInBotScope(scope, start.project_id ?? "")) return yield* Effect.fail(unavailable());

    const [command] = yield* ownerCommand(sql, turn, call, start.source_id);

    if (!command) return yield* Effect.fail(new Invalid("A new direct stop request from the owner is required."));
    const active = yield* activeTarget(sql, bot, threadId, root, start.call_id);

    const others = yield* sql<{
      id: string;
      title: string;
    }>`SELECT th.id,th.title FROM bot_started_threads d JOIN threads th ON th.id=d.thread_id
      WHERE d.bot_id=${bot} AND th.owner_user_id=${owner}
        AND th.deleted_at IS NULL AND th.archived_at IS NULL AND th.moved_to IS NULL
        AND (EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=th.id AND u.id<>${active.id} AND u.status IN ('queued','running')
            AND NOT ${delegationStopped(sql, sql`u.thread_id`, sql`u.id`)})
          OR EXISTS (SELECT 1 FROM interaction_requests q WHERE q.thread_id=th.id AND q.turn_id<>${active.id} AND q.status='pending'))`;

    const stop = directStop(command.text, start.original, threadId, start.title, others);

    if (stop === undefined) return yield* Effect.fail(new Invalid("A direct stop request from the owner is required."));
    const direct = command.approved === null && command.policy !== "always" && stop;

    if (execute && !direct && !command.approved)
      return yield* Effect.fail(new Invalid("This stop needs an owner decision."));

    return {
      threadId,
      turnId: active.id,
      workerId: start.worker_id,
      queued: active.status === "queued",
      dispatch: active.status === "running" || (active.status === "queued" && Boolean(active.dispatched)),
      direct,
      title: start.title,
      sourceId: start.source_id,
      callId: start.call_id,
    };
  });
}

export function stopDelegation(owner: string, turn: BotTurn, call: StoredCall) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const target = yield* cancelTarget(owner, turn, call, true);
    const { threadId, turnId, sourceId, callId } = target;
    const now = databaseNow(sql);

    if (target.queued) {
      yield* sql`UPDATE turns SET status='cancelled', completed_at=${now} WHERE thread_id=${threadId} AND id=${turnId} AND status='queued'`;
      yield* sql`UPDATE worker_commands SET status='expired', completed_at=${now}
        WHERE turn_id=${turnId} AND kind='startTurn' AND status IN ('pending','delivered')`;
    }

    yield* sql`UPDATE bot_thread_watches SET delivered=true WHERE call_id=${callId}`;

    // A normal dismissal would enqueue an answer. Stopping the task must suppress that path,
    // including the fallback queued by a dropped answer steer.
    const steers = yield* sql<{
      id: string;
    }>`UPDATE turn_steers SET status='failed', reason='Task stopped by owner', updated_at=${now}
      WHERE thread_id=${threadId} AND status IN ('pending','accepted','dropped')
        AND (id,agent_call_id) IN (SELECT answer_steer_id,question_call_id FROM interaction_requests
          WHERE thread_id=${threadId} AND turn_id=${turnId}) RETURNING id`;

    for (const steer of steers) {
      yield* sql`UPDATE worker_commands SET status='expired',completed_at=${now}
        WHERE id=${steer.id} AND kind='steerTurn' AND status IN ('pending','delivered')`;
      yield* sql`UPDATE interaction_requests SET answer_delivery='cancelled' WHERE answer_steer_id=${steer.id}`;
    }

    yield* sql`UPDATE interaction_requests SET answer_delivery='cancelled'
      WHERE thread_id=${threadId} AND turn_id=${turnId} AND answer_delivery IN ('pending','consumed')`;

    const cancelled = yield* sql<InteractionRow>`UPDATE interaction_requests SET status='cancelled',answered_at=${now},
      answer_delivery=CASE WHEN question_call_id IS NOT NULL THEN 'cancelled' END
      WHERE thread_id=${threadId} AND turn_id=${turnId} AND status='pending' RETURNING *`.pipe(interactionRows(sql));

    for (const row of cancelled) {
      yield* writeInteractionTimeline(sql, row);

      if (isBrowserHandoff(row))
        yield* sql`UPDATE bot_messages SET message_key=${"activity:cancelled-browser-handoff:" + threadId + ":" + row.id}, text='Browser request cancelled'
          WHERE turn_id=${sourceId} AND bot_id=${turn.bot_id} AND kind='event' AND sender_id='activity' AND recipient_id='user'
            AND message_key=${"activity:" + browserHandoffKey + ":" + threadId + ":" + row.id}`;
    }

    const handoff = cancelled.some(isBrowserHandoff);

    if (handoff) yield* sql`UPDATE bots SET revision=revision+1 WHERE id=${turn.bot_id} AND owner_user_id=${owner}`;

    return { ...target, interactions: cancelled.map(toInteraction), handoff };
  });
}
