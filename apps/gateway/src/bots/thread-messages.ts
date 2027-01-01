import { delegationStopped } from "../store/delegation-stop.ts";
import { watchReturnsAllowed } from "./watch-return-access.ts";
import { browserQuestion, browserReturnCall } from "./browser-handoff-receipt.ts";
import { rowLock } from "./storage.ts";
import { DEFAULT_BUS_LIMITS, type AgentBusArgs, type AttachmentLimits } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { insertCall, turnRef } from "../store/agent-bus-queries.ts";
import type { CallSource } from "../store/agent-bus-types.ts";
import { BOT_THREADS_DISCONNECTED, lockedBotThreadConnection } from "../store/module-access.ts";
import { Invalid } from "../store/store.ts";
import { DISPATCHED } from "../store/turn-select.ts";
import { canReportBotTurn, hasSendOnlyBotInput } from "./report-origin.ts";
import { originOf } from "./routines.ts";
import type { BotCore } from "./store-queue.ts";
import { botThreadNoticeTitle } from "./thread-notice.ts";
import type { ThreadFileTransfer } from "./types.ts";
import { admitChannelContinuation } from "../messengers/conversation-access.ts";
import { AttachmentStore } from "../store/attachments.ts";
import { commitThreadFileTransfer, lockImageSource } from "../store/image-publications.ts";
import type { BotTurn } from "./types.ts";
import { BOT_PROJECT_UNAVAILABLE, projectInBotScope, readBotProjectIds } from "./project-scope.ts";

type Origin = Pick<
  BotTurn,
  "bot_id" | "routine_id" | "routine_title" | "conversation_id" | "slack_context_epoch" | "hops"
>;

/** A steer belongs to its running turn only once the worker confirms entry. A fallback owns its queued turn. */
function latestDelegationOrigin(sql: SqlClient.SqlClient, source: CallSource) {
  return sql<
    Origin & { call_id: string }
  >`SELECT w.call_id,bt.bot_id, bt.conversation_id, CAST(bt.slack_context_epoch AS TEXT) AS slack_context_epoch, bt.routine_id, bt.routine_title,
      max(w.hops) OVER () AS hops
    FROM bot_thread_watches w JOIN bot_tool_calls c ON c.id=w.call_id
    JOIN bot_turns bt ON bt.id=c.turn_id AND bt.bot_id=w.bot_id
    LEFT JOIN turn_steers s ON s.id=w.target_steer_id AND s.thread_id=w.target_thread_id
    WHERE w.target_thread_id=${source.threadId}
      AND (CASE WHEN w.target_steer_id IS NULL THEN w.target_turn_id
            WHEN s.status='delivered' THEN s.turn_id WHEN s.status='queued' THEN s.queued_turn_id END)=${source.turnId.toLowerCase()}
    ORDER BY w.call_id DESC LIMIT 1`;
}

function linkedBotInput(sql: SqlClient.SqlClient, owner: string, source: CallSource) {
  return sql`SELECT 1 FROM computer_agent_calls c
    LEFT JOIN turn_steers s ON s.id=c.target_steer_id AND s.thread_id=c.target_id
    WHERE c.owner_user_id=${owner} AND c.direction='incoming' AND c.actor_kind='bot'
      AND c.target_kind='thread' AND c.target_id=${source.threadId}
      AND (CASE WHEN c.target_steer_id IS NULL THEN c.target_turn_id
           WHEN s.status='delivered' THEN s.turn_id WHEN s.status='queued' THEN s.queued_turn_id END)=${source.turnId.toLowerCase()}
    LIMIT 1`;
}

function delegatingBotTarget(sql: SqlClient.SqlClient, owner: string, source: CallSource, withFiles: boolean) {
  return Effect.gen(function* () {
    if (!(yield* lockedBotThreadConnection(sql, owner)))
      return yield* Effect.fail(new Invalid(BOT_THREADS_DISCONNECTED));

    // Lock bot first, as bot actions do. Lifecycle and module changes cannot race admission.
    const creator = (yield* sql<{ bot_id: string; files: boolean }>`SELECT b.id AS bot_id,
      coalesce(CAST(b.configuration->'files' AS TEXT),'') NOT IN ('false','"false"') AS files
      FROM bot_started_threads d JOIN bots b ON b.id=d.bot_id
      WHERE d.thread_id=${source.threadId} AND b.owner_user_id=${owner}
        AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL ${rowLock(sql, sql`FOR UPDATE OF b`)}`)[0];

    if (!creator) return yield* Effect.fail(new Invalid("This thread has no active delegating bot."));

    const turn = (yield* sql<{
      hops: number;
      title: string;
      project_id: string;
      send_only: boolean;
      browser_answer: boolean;
    }>`SELECT u.hops, t.title, t.project_id, ${hasSendOnlyBotInput(sql, sql`t.id`, sql`u.id`)} AS send_only,
      EXISTS (SELECT 1 FROM interaction_requests q WHERE q.id=u.agent_call_id
        AND q.answer_turn_id=u.id AND q.thread_id=u.thread_id AND ${browserQuestion(sql)}) AS browser_answer
      FROM threads t JOIN turns u ON u.thread_id=t.id
      WHERE t.id=${source.threadId} AND t.owner_user_id=${owner} AND u.id=${turnRef(sql, source)}
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL
      AND NOT ${delegationStopped(sql, sql`u.thread_id`, sql`u.id`)}
      AND u.rewind_id IS NULL AND (u.status='running' OR (u.status='queued' AND ${sql.literal(DISPATCHED)}))
      ${rowLock(sql, sql`FOR UPDATE OF t, u`)}`)[0];

    if (!turn) return yield* Effect.fail(new Invalid("Only the current turn can message its delegating bot."));

    if (turn.send_only) return yield* Effect.fail(new Invalid("This turn includes a message with no return route."));
    const scope = yield* readBotProjectIds(sql, owner, creator.bot_id);

    if (!projectInBotScope(scope, turn.project_id)) return yield* Effect.fail(new Invalid(BOT_PROJECT_UNAVAILABLE));

    // A delivered watch can still identify the source of input to this turn.
    const [origin] = yield* latestDelegationOrigin(sql, source);

    if ((yield* linkedBotInput(sql, owner, source)).length)
      return yield* Effect.fail(new Invalid("This turn has multiple bot message origins."));

    if (origin || withFiles || turn.browser_answer) {
      const report = { requireSingleOrigin: true, browserReturnTo: creator.bot_id, reportDismissal: !withFiles };

      const safe = yield* sql`SELECT 1 FROM turns source_turn WHERE source_turn.id=${source.turnId.toLowerCase()}
          ${turn.browser_answer ? sql`AND ${browserReturnCall(sql, sql`${creator.bot_id}`, sql`source_turn`, !withFiles)} IS NOT NULL` : sql``}
          AND ${canReportBotTurn(sql, sql`source_turn.thread_id`, sql`source_turn.id`, report)}`;

      if (!safe.length) return yield* Effect.fail(new Invalid("This turn has multiple message origins."));
    }

    if (origin && !(yield* watchReturnsAllowed(sql, [origin.call_id])))
      return yield* Effect.fail(new Invalid("This delegation no longer has a return route."));

    if (origin && origin.bot_id !== creator.bot_id)
      return yield* Effect.fail(new Invalid("This turn was delegated by a different bot."));

    // The watch reserves its return hop. A steer may have entered a turn deeper in another chain.
    const hops = Math.max(turn.hops + 1, origin?.hops ?? 0);

    if (hops > DEFAULT_BUS_LIMITS.maxHops)
      return yield* Effect.fail(new Invalid("This automated conversation reached its step limit."));

    if (withFiles) {
      if (!creator.files)
        return yield* Effect.fail(
          new Invalid("Files are disabled for the delegating bot. Send a message without attachments."),
        );

      if (origin?.routine_id)
        return yield* Effect.fail(
          new Invalid("Bot routine messages only accept text. Send a message without attachments."),
        );

      if (origin?.conversation_id)
        yield* admitChannelContinuation(sql, creator.bot_id, origin.conversation_id, origin.slack_context_epoch);
    }

    return { botId: creator.bot_id, title: botThreadNoticeTitle(turn.title), hops, origin: originOf(origin) };
  });
}

export function checkThreadFileRecipient(sql: SqlClient.SqlClient, owner: string, source: CallSource) {
  return sql.withTransaction(delegatingBotTarget(sql, owner, source, true)).pipe(Effect.asVoid);
}

export function messageDelegatingBot(
  sql: SqlClient.SqlClient,
  core: BotCore,
  owner: string,
  source: CallSource,
  args: AgentBusArgs["message_delegating_bot"],
  limits?: AttachmentLimits,
  transfer?: ThreadFileTransfer,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const { botId, title, hops, origin } = yield* delegatingBotTarget(sql, owner, source, Boolean(transfer));
      const attachmentIds: string[] = [];

      if (transfer) {
        yield* lockImageSource(sql, transfer.input);
        yield* commitThreadFileTransfer(sql, source.callId, transfer.lease, transfer.chargedBytes);
        const store = yield* AttachmentStore;

        for (const file of transfer.files) {
          const attachment = yield* store.create({ ownerUserId: owner, ...file });
          attachmentIds.push(attachment.id);
        }
      }

      const turnId = yield* core.enqueue(
        owner,
        botId,
        `Message from the running thread "${title}" (thread_id: ${source.threadId}):\n${args.text}`,
        `thread-message:${source.callId}`,
        {
          hops,
          sender: source.threadId,
          event: attachmentIds.length === 0,
          displayText: args.text,
          attachmentIds,
          attachmentLimits: limits,
          ...origin,
        },
      );

      const result = {
        bot_id: botId,
        turn_id: turnId,
        delivery: "queue",
        ...(attachmentIds.length && { attachment_count: attachmentIds.length }),
      };

      yield* insertCall(sql, {
        source,
        tool: "message_delegating_bot",
        args: { text: args.text, ...(attachmentIds.length && { attachment_count: attachmentIds.length }) },
        status: "completed",
        result,
      });

      return result;
    }),
  );
}
