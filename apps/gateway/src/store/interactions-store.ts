import { delegationStopped } from "./delegation-stop.ts";
import { create, fromJsonString } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ThreadEventSchema, ui, type InteractionRequest, type ThreadEvent } from "@canopy/contracts";
import { bindQuestionFiles, type StoredAnswerAttachment } from "./question-attachments.ts";
import { decodeUserAnswers, type AttachmentLimits } from "@canopy/domain";
import { parseObject } from "@canopy/domain/json";
import { Effect, Result } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound, one, type Fx } from "./errors.ts";
import { databaseNow, isSqlite, rowLock, threadEventPayloads, uuidSet } from "./storage-sql.ts";
import { interactionRows } from "./interaction-record.ts";
import { browserHandoffAnswer, isBrowserHandoff } from "./browser-handoff.ts";
import { writeInteractionTimeline } from "./interaction-timeline.ts";
import { BOT_THREADS_DISCONNECTED, lockedBotThreadConnection } from "./module-access.ts";
import { storedQuestions } from "./questions.ts";
import { answerModels } from "./answer-models.ts";
import type { InteractionRow } from "./rows.ts";
import { interactionKind, toInteraction } from "./ui-mappers.ts";
import { desktopConsent, ownerDesktopPermission, type DesktopConsentContext } from "./desktop-consent.ts";
import { validateDesktopAnswer } from "./desktop-answer.ts";
import { DESKTOP_ELEVATION_PERMISSION } from "./desktop-elevation.ts";
import {
  SSH_SHELL,
  SshPermissionConflict,
  isSshPermission,
  sshPermissionExpired,
  storedSshPermission,
  validateSshAnswer,
} from "./ssh-permission.ts";

export type InteractionBotAnswerer = { id: string; callId?: string } | { linkedBotId: string };

export type InteractionAnswerer =
  | {
      userId: string;
      bot?: InteractionBotAnswerer;
      ownerDecision?: "authenticated" | "forwarded";
      ownerCardId?: string;
      turnPermission?: boolean;
      browserReturn?: boolean;
    }
  | { threadId: string };

export interface InteractionStore {
  expireInteraction(requestId: string, threadId: string): Fx<ui.Interaction | undefined>;
  /** Pending interactions of the thread's finished turns expire (nothing can answer them any more). */
  expireEndedInteractions(threadId: string): Fx<ui.Interaction[]>;
  recordInteraction(
    request: InteractionRequest,
    connectorFingerprint?: string,
    desktop?: DesktopConsentContext,
  ): Fx<ui.Interaction>;
  /** Answered by the user, or by the parent thread's agent (answer_interaction on the agent bus). */
  answerInteraction(
    requestId: string,
    by: InteractionAnswerer,
    answer: ui.AnswerInteractionRequest,
    limits?: AttachmentLimits,
  ): Fx<ui.Interaction>;
  pendingInteractions(threadId: string, ids?: string[]): Fx<ui.Interaction[]>;
  interactionAnswer(
    requestId: string,
    scope?: { threadId: string; workerId: string },
  ): Fx<
    | {
        threadId: string;
        answer: ui.AnswerInteractionRequest;
        attachments?: StoredAnswerAttachment[];
        cancelledByGateway?: boolean;
        answeredAt?: number;
        automatic?: boolean;
      }
    | undefined
  >;
  interactionEvent(requestId: string): Fx<{ seq: bigint; event: ThreadEvent } | undefined>;
}

/** Reconnects replay stored answers, except for SSH where only the cancellation acknowledgement is safe. */
function interactionAnswer(
  sql: SqlClient.SqlClient,
  requestId: string,
  scope?: { threadId: string; workerId: string },
) {
  return sql<
    InteractionRow & { answered_at: Date | string; stopped: boolean }
  >`SELECT q.*, ${delegationStopped(sql, sql`q.thread_id`, sql`q.turn_id`)} AS stopped
      FROM interaction_requests q WHERE q.id = ${requestId} AND q.status <> 'pending'
    ${
      scope
        ? sql`AND q.thread_id = ${scope.threadId} AND EXISTS (
      SELECT 1 FROM threads t WHERE t.id = q.thread_id AND t.worker_id = ${scope.workerId}
    )`
        : sql``
    }`.pipe(
    interactionRows(sql),
    Effect.map((rows) => {
      const row = rows[0];

      if (!row) return undefined;

      if (row.stopped || row.status === "expired" || storedSshPermission(row))
        return {
          threadId: row.thread_id,
          cancelledByGateway: true,
          answer: create(ui.AnswerInteractionRequestSchema, { requestId, cancelled: true }),
        };

      if (!row.response) return undefined;
      const { attachments, ...answer } = row.response;

      return {
        threadId: row.thread_id,
        answeredAt: new Date(row.answered_at).getTime(),
        automatic: answer.automatic === true,
        ...(attachments && { attachments }),
        answer: create(ui.AnswerInteractionRequestSchema, { requestId, ...answer }),
      };
    }),
  );
}

function interactionExpiry(
  sql: SqlClient.SqlClient,
): Pick<InteractionStore, "expireInteraction" | "expireEndedInteractions"> {
  return {
    expireInteraction: (requestId, threadId) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT id FROM threads WHERE id = ${threadId} ${rowLock(sql)}`;

          // A get_answers cancellation must not dismiss an SSH prompt. The worker cancels via recordInteraction.
          const rows =
            yield* sql<InteractionRow>`UPDATE interaction_requests SET status = 'expired', answered_at = ${databaseNow(sql)}
        WHERE id = ${requestId} AND thread_id = ${threadId} AND status = 'pending'
          AND NOT (kind='permission' AND tool_name=${SSH_SHELL})
          AND (question_call_id IS NULL OR question_wait) RETURNING *`.pipe(interactionRows(sql));

          if (!rows[0]) return undefined;
          yield* writeInteractionTimeline(sql, rows[0]);

          return toInteraction(rows[0]);
        }),
      ),
    expireEndedInteractions: (threadId) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT id FROM threads WHERE id = ${threadId} ${rowLock(sql)}`;

          const rows = yield* sql<InteractionRow>`
              UPDATE interaction_requests AS q SET status = 'expired', answered_at = ${databaseNow(sql)}
                FROM turns u
               WHERE u.id = q.turn_id AND q.thread_id = ${threadId} AND q.status = 'pending'
                 AND (u.status IN ('completed', 'interrupted', 'failed', 'cancelled') OR q.expires_at <= ${databaseNow(sql)})
                 AND (q.question_call_id IS NULL OR q.question_wait)
              RETURNING ${isSqlite(sql) ? sql`*` : sql`q.*`}`.pipe(interactionRows(sql));

          for (const row of rows) yield* writeInteractionTimeline(sql, row);

          return rows.map(toInteraction);
        }),
      ),
  };
}

function recordInteraction(
  sql: SqlClient.SqlClient,
  request: InteractionRequest,
  connectorFingerprint?: string,
  desktop?: DesktopConsentContext,
) {
  const ssh = isSshPermission(request);
  const desktopOnly = ownerDesktopPermission(request.toolName);
  const ownerOnly = ssh || desktopOnly;

  return sql.withTransaction(
    Effect.gen(function* () {
      const thread = yield* one(
        yield* sql<{ id: string; interaction_route: string }>`
        SELECT id, interaction_route FROM threads WHERE id=${request.threadId} AND deleted_at IS NULL ${rowLock(sql)}`,
        "thread",
      );

      const [known] = yield* sql<
        InteractionRow & { connector_fingerprint: string | null }
      >`SELECT * FROM interaction_requests WHERE id = ${request.requestId}`.pipe(interactionRows(sql));

      if (request.toolName === "ask_user" && parseObject(request.requestJson)["browser_handoff"] === true)
        return yield* Effect.fail(new Invalid("Browser handoffs require the ask_user agent tool."));

      if (known) {
        // A live SSH operation never resumes on a later link. Retire a repeated pending ID,
        // but never return a previous decision to a different tool or a new operation.
        if (
          ssh !== storedSshPermission(known) ||
          (ssh && (known.thread_id !== thread.id || known.status !== "pending"))
        )
          return yield* Effect.fail(new SshPermissionConflict());

        if (isBrowserHandoff(known)) return yield* Effect.fail(new Invalid("Browser handoff ID already used"));

        // Never reuse a durable desktop decision on another link.
        if (desktopOnly) return yield* Effect.fail(new Invalid("Desktop permission ID already used"));

        if (known.thread_id !== thread.id)
          return yield* Effect.fail(new Invalid("interaction belongs to another thread"));

        if (
          known.connector_fingerprint === "legacy" &&
          connectorFingerprint &&
          !request.requestJson.includes("[REDACTED]")
        ) {
          // 0181 marks only complete pre-upgrade cards. Compare structured JSON, including object key order independence.
          const bound = yield* sql`UPDATE interaction_requests SET connector_fingerprint=${connectorFingerprint}
            WHERE id=${request.requestId} AND connector_fingerprint='legacy'
            AND thread_id=${request.threadId} AND turn_id=${request.turnId} AND item_id=${request.itemId}
            AND kind='permission' AND tool_name=${request.toolName} AND ${isSqlite(sql) ? sql`canopy_json_equal(request,${request.requestJson})` : sql`request=${request.requestJson}::jsonb`} RETURNING id`;

          if (!bound.length) return yield* Effect.fail(new Invalid("Connector approval does not match this action"));
        } else if (known.connector_fingerprint !== (connectorFingerprint ?? null))
          return yield* Effect.fail(new Invalid("Connector approval does not match this action"));

        if ((request.cancelled || ssh) && known.status === "pending") {
          const expired = yield* sql<InteractionRow>`UPDATE interaction_requests
            SET status = 'expired', answered_at = ${databaseNow(sql)} WHERE id = ${request.requestId} RETURNING *`.pipe(
            interactionRows(sql),
          );

          yield* writeInteractionTimeline(sql, expired[0]!);

          return toInteraction(expired[0]!);
        }

        return toInteraction(known);
      }

      // Reserve the single-use elevation ID even when no prompt is needed.
      const consent =
        request.toolName === DESKTOP_ELEVATION_PERMISSION && desktop
          ? ((yield* desktopConsent(sql, desktop, request)) ??
            (desktop.automatic ? { allow: true, automatic: true } : undefined))
          : undefined;

      const decision =
        consent && desktop
          ? sql`'allowed', ${desktop.owner}, ${databaseNow(sql)}, ${JSON.stringify(consent)}`
          : sql`'pending', NULL, NULL, NULL`;

      const rows = yield* sql<InteractionRow>`
            INSERT INTO interaction_requests (id, thread_id, turn_id, item_id, kind, tool_name, request, routed_to, expires_at, connector_fingerprint, status, answered_by, answered_at, response)
            VALUES (${request.requestId.toLowerCase()}, ${thread.id},
                    (SELECT id FROM turns WHERE id = ${request.turnId || null} AND thread_id = ${request.threadId}),
                    ${request.itemId || null}, ${interactionKind(request.kind)}, ${request.toolName}, ${request.requestJson || "{}"},
                    ${ownerOnly ? "human" : thread.interaction_route}, ${request.expiresAt ? timestampDate(request.expiresAt) : null}, ${connectorFingerprint ?? null}, ${decision})
            ON CONFLICT (id) DO UPDATE SET request = interaction_requests.request
            WHERE interaction_requests.thread_id = EXCLUDED.thread_id
              AND NOT ${ownerOnly}
              AND NOT (interaction_requests.kind='permission' AND interaction_requests.tool_name=${SSH_SHELL})
              AND interaction_requests.connector_fingerprint IS NOT DISTINCT FROM EXCLUDED.connector_fingerprint
            RETURNING *`.pipe(interactionRows(sql));

      const row = yield* one(rows, "interaction");

      const ended = yield* sql`SELECT id FROM turns WHERE id = ${row.turn_id}
        AND (status IN ('completed', 'interrupted', 'failed', 'cancelled')
          OR ${delegationStopped(sql, sql`turns.thread_id`, sql`turns.id`)})`;

      const rewinding = yield* sql`SELECT id FROM threads WHERE id=${row.thread_id} AND rewind_pending_id IS NOT NULL`;

      if (request.cancelled || ended.length || rewinding.length || (ssh && (yield* sshPermissionExpired(sql, row)))) {
        yield* sql`UPDATE interaction_requests SET status = 'expired', answered_at = ${databaseNow(sql)} WHERE id = ${row.id}`;
        row.status = "expired";
      }

      yield* writeInteractionTimeline(sql, row);

      return toInteraction(row);
    }),
  );
}

export function interactionStore(sql: SqlClient.SqlClient): InteractionStore {
  return {
    ...interactionExpiry(sql),
    recordInteraction: (request, fingerprint, desktop) => recordInteraction(sql, request, fingerprint, desktop),

    answerInteraction: (requestId, by, incoming, limits) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const found = yield* one(
              yield* sql<{ thread_id: string }>`SELECT thread_id FROM interaction_requests WHERE id = ${requestId}`,
              "interaction",
            );

            const target = yield* one(
              yield* sql<{ owner_user_id: string }>`
              SELECT owner_user_id FROM threads WHERE id=${found.thread_id} AND deleted_at IS NULL`,
              "thread",
            );

            if ("userId" in by && target.owner_user_id !== by.userId.toLowerCase())
              return yield* Effect.fail(new NotFound("interaction not found"));

            if (incoming.botThreadAccess && !(yield* lockedBotThreadConnection(sql, target.owner_user_id)))
              return yield* Effect.fail(new Invalid(BOT_THREADS_DISCONNECTED));

            yield* sql`SELECT id FROM threads WHERE id = ${found.thread_id} ${rowLock(sql)}`;

            const current = yield* one(
              yield* sql<InteractionRow>`SELECT * FROM interaction_requests WHERE id = ${requestId} ${rowLock(sql)}`.pipe(
                interactionRows(sql),
              ),
              "interaction",
            );

            if (current.status === "expired") return current;

            if (current.status !== "pending")
              return yield* Effect.fail(new Invalid(`interaction is already ${current.status}`));

            const answer = yield* browserHandoffAnswer(current, by, incoming);
            yield* validateDesktopAnswer(sql, current, by, answer);
            const ssh = storedSshPermission(current);

            if (ssh) yield* validateSshAnswer(current, by, answer);

            const ended = yield* sql`SELECT id FROM turns WHERE id = ${current.turn_id}
            AND status IN ('completed', 'interrupted', 'failed', 'cancelled')`;

            if (
              (ended.length ||
                (current.expires_at && new Date(current.expires_at).getTime() <= Date.now()) ||
                (ssh && (yield* sshPermissionExpired(sql, current)))) &&
              (!current.question_call_id || current.question_wait)
            ) {
              const rows =
                yield* sql<InteractionRow>`UPDATE interaction_requests SET status = 'expired', answered_at = ${databaseNow(sql)}
              WHERE id = ${requestId} RETURNING *`.pipe(interactionRows(sql));

              yield* writeInteractionTimeline(sql, rows[0]!);

              return rows[0]!;
            }

            if (current.question_call_id && !answer.cancelled) {
              const decoded = decodeUserAnswers(answer.answerJson, storedQuestions(current.request));

              if (Result.isFailure(decoded)) return yield* Effect.fail(new Invalid(decoded.failure));
            }

            const attachments = yield* bindQuestionFiles(sql, current, by, incoming, limits);

            const status = answer.cancelled
              ? "cancelled"
              : current.kind === "permission"
                ? answer.allow
                  ? "allowed"
                  : "declined"
                : "answered";

            // Cancellation has no author (interaction_requests_answered_by).
            const userId = "userId" in by && !answer.cancelled ? target.owner_user_id : null;
            const threadId = "threadId" in by && !answer.cancelled ? by.threadId.toLowerCase() : null;
            const bot = "bot" in by && !answer.cancelled ? by.bot : undefined;

            const response = {
              answerModels: yield* answerModels(sql, current, by, answer),
              allow: answer.allow,
              ...("turnPermission" in by && by.turnPermission && { automatic: true }),
              allowForSession: answer.allowForSession,
              ...(answer.desktopInputScope && { desktopInputScope: answer.desktopInputScope }),
              message: answer.message,
              answerJson: answer.answerJson,
              ...(attachments && { attachments }),
              cancelled: answer.cancelled,
              ...(bot && "linkedBotId" in bot && { answeredByBotId: bot.linkedBotId }),
              ...(bot &&
                "callId" in bot &&
                bot.callId &&
                current.question_call_id &&
                current.question_wait === false && { botCallId: bot.callId }),
            };

            const rows = yield* sql<InteractionRow>`
                UPDATE interaction_requests SET status = ${status}, answered_by = ${userId}, answered_by_thread_id = ${threadId},
                       answered_by_bot_id = ${bot && "id" in bot ? bot.id.toLowerCase() : null},
                       answered_at = ${databaseNow(sql)},
                       response = ${JSON.stringify(response)},
                       answer_delivery = CASE WHEN question_call_id IS NOT NULL THEN 'pending' ELSE NULL END
                 WHERE id = ${requestId} RETURNING *`.pipe(interactionRows(sql));

            const row = yield* one(rows, "interaction");
            yield* writeInteractionTimeline(sql, row);

            return row;
          }),
        )
        .pipe(Effect.map(toInteraction)),

    interactionEvent: (requestId) =>
      sql<{ seq: string; payload: string }>`
            SELECT CAST(e.seq AS TEXT) AS seq, CAST(e.payload AS TEXT) AS payload FROM interaction_requests q
              JOIN thread_items i ON i.thread_id = q.thread_id AND i.item_id = 'interaction-' || q.id
              JOIN ${threadEventPayloads(sql)} e ON e.thread_id = i.thread_id AND e.seq = i.last_seq
             WHERE q.id = ${requestId}`.pipe(
        Effect.map((rows) =>
          rows[0] ? { seq: BigInt(rows[0].seq), event: fromJsonString(ThreadEventSchema, rows[0].payload) } : undefined,
        ),
      ),

    pendingInteractions: (threadId, ids) =>
      sql<InteractionRow>`SELECT * FROM interaction_requests WHERE thread_id = ${threadId} AND status = 'pending'
        ${ids === undefined ? sql`` : sql`AND id IN (${uuidSet(sql, ids)})`} ORDER BY created_at`.pipe(
        interactionRows(sql),
        Effect.map((rows) => rows.map(toInteraction)),
      ),

    interactionAnswer: (requestId, scope) => interactionAnswer(sql, requestId, scope),
  };
}
