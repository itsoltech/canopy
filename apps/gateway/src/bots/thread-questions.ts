import { SSH_SHELL } from "../store/ssh-permission.ts";
import { DESKTOP_BACKGROUND_PERMISSION, REMOTE_DESKTOP_PERMISSION } from "../store/desktop-consent.ts";
import { DESKTOP_ELEVATION_PERMISSION } from "../store/desktop-elevation.ts";
import { browserQuestion } from "./browser-handoff-receipt.ts";
import { deliverBrowserHandoffs } from "./browser-handoff.ts";
import { watchReturnsAllowed } from "./watch-return-access.ts";
import { turnRows, rowLock, uuidSet, isSqlite, databaseNow } from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BotTurn } from "./types.ts";
import type { BotCore } from "./store-queue.ts";
import { originOf } from "./routines.ts";
import { botThreadNoticeTitle, botThreadPermissionPrompt } from "./thread-notice.ts";
import { canReportBotTurn } from "./report-origin.ts";
import { hasThreadNotice } from "./watch-completion.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { projectInBotScope, readBotProjectIds } from "./project-scope.ts";

/** Only a candidate for the audience check. Never deliver directly from this query. */
export function threadQuestionCandidates(sql: SqlClient.SqlClient) {
  const join = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

  return sql`
  FROM interaction_requests q
  ${join} bot_thread_watches w ON w.target_turn_id = q.turn_id AND w.target_thread_id = q.thread_id
  ${join} bots b ON b.id = w.bot_id
  ${join} threads th ON th.id = w.target_thread_id AND th.owner_user_id = b.owner_user_id
  WHERE NOT w.delivered AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
    AND q.status = 'pending' AND NOT coalesce((${browserQuestion(sql)}),false) AND (q.kind IN ('question', 'elicitation') OR (
      q.kind = 'permission' AND q.tool_name NOT IN (${DESKTOP_BACKGROUND_PERMISSION}, ${DESKTOP_ELEVATION_PERMISSION}, ${REMOTE_DESKTOP_PERMISSION}, ${SSH_SHELL})
      AND (q.expires_at IS NULL OR q.expires_at>${databaseNow(sql)})
      AND th.archived_at IS NULL AND th.deleted_at IS NULL AND th.moved_to IS NULL
      AND EXISTS (SELECT 1 FROM turns u WHERE u.id=q.turn_id AND u.thread_id=th.id
        AND u.status IN ('queued','running') AND u.trigger='bot' AND u.bot_call_id=w.call_id)))
    AND NOT EXISTS (
      SELECT 1 FROM bot_thread_question_deliveries d WHERE d.call_id = w.call_id AND d.request_id = q.id
    )`;
}

export function pendingThreadQuestions(sql: SqlClient.SqlClient) {
  return sql`${threadQuestionCandidates(sql)}
    AND ${canReportBotTurn(sql, sql`w.target_thread_id`, sql`w.target_turn_id`, { includeApprovedAnswers: true })}`;
}

export const deliverySources = (sql: SqlClient.SqlClient, ids: readonly string[]) =>
  ids.length
    ? sql<
        BotTurn & { call_id: string; origin_enabled: boolean; shared: boolean }
      >`SELECT t.*, CAST(t.slack_context_epoch AS TEXT) AS slack_context_epoch,c.id AS call_id, ${sharedBotTurn(sql)} AS shared,
    (t.routine_id IS NULL OR coalesce(r.enabled AND r.deleted_at IS NULL,false)) AS origin_enabled
    FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id LEFT JOIN bot_routines r ON r.id=t.routine_id
    WHERE c.id IN (${uuidSet(sql, ids)})`.pipe(
        turnRows(sql),
        Effect.map(
          (rows) =>
            new Map(
              rows.map((row) => [
                row.call_id,
                { ...row, shared: Boolean(row.shared), origin_enabled: Boolean(row.origin_enabled) },
              ]),
            ),
        ),
      )
    : Effect.succeed(new Map<string, BotTurn & { origin_enabled: boolean; shared: boolean }>());

export const deliverThreadQuestions = (sql: SqlClient.SqlClient, core: BotCore, owner: string) =>
  Effect.gen(function* () {
    yield* deliverBrowserHandoffs(sql, core, owner);

    const questions = yield* sql<{
      call_id: string;
      bot_id: string;
      owner_user_id: string;
      thread_id: string;
      target_turn_id: string;
      project_id: string;
      request_id: string;
      kind: string;
      title: string;
      hops: number;
    }>`SELECT w.call_id, w.bot_id, w.target_turn_id, b.owner_user_id, th.id AS thread_id, th.project_id, q.id AS request_id, q.kind, th.title, w.hops
      ${pendingThreadQuestions(sql)} AND b.owner_user_id=${owner}
      ORDER BY q.created_at, q.id, w.call_id DESC LIMIT 32 ${rowLock(sql, sql`FOR UPDATE OF b, w SKIP LOCKED`)}`;

    const sources = yield* deliverySources(
      sql,
      questions.map((q) => q.call_id),
    );

    for (const q of questions) {
      const source = sources.get(q.call_id);

      const receipt = yield* sql`INSERT INTO bot_thread_question_deliveries(call_id, request_id)
        VALUES (${q.call_id}, ${q.request_id}) ON CONFLICT DO NOTHING RETURNING request_id`;

      if (
        !receipt.length ||
        !(source?.origin_enabled ?? true) ||
        !(yield* core.originEnabled(source)) ||
        !(yield* watchReturnsAllowed(sql, [q.call_id]))
      )
        continue;
      const scope = yield* readBotProjectIds(sql, owner, q.bot_id);

      if (
        !projectInBotScope(scope, q.project_id) ||
        (yield* hasThreadNotice(sql, q.bot_id, q.target_turn_id, source, q.request_id))
      )
        continue;
      const title = botThreadNoticeTitle(q.title);

      yield* core.enqueue(
        q.owner_user_id,
        q.bot_id,
        q.kind === "permission"
          ? botThreadPermissionPrompt(title, q.thread_id, q.request_id)
          : `Thread "${title}" (thread_id: ${q.thread_id}) is waiting for input (request_id: ${q.request_id}).\nUse read_thread to see the request. Check earlier owner answers and later corrections first, including replies in chat. Ask only for missing details. When the owner needs to decide, use ask_user to present the thread’s questions and choices together. For a single_choice question, copy the exact question and option labels in order into ask_user, without translating or paraphrasing them. When the card is parked, end this turn and let Canopy handle the decision. For a multiple_choice question, preserve its options and set multiple: true on that question. Wait for their answer before proposing it through answer_interaction, which still requires approval. If they dismiss the card, leave the thread request open. If the thread request expires, look for a matching pending request before asking the agent for a new one with wait=false. Never guess a choice or use a message to bypass approval.`,
        `thread-question:${q.call_id}:${q.request_id}`,
        {
          hops: q.hops,
          sender: q.thread_id,
          event: true,
          displayText: q.kind === "permission" ? `“${title}” needs approval` : `“${title}” needs input`,
          ...originOf(source),
        },
      );
    }
  });
