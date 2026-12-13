import { bindTurnAttachments } from "./attachments.ts";
import { forkChain } from "./range-seed.ts";
import { interactionRows } from "./interaction-record.ts";
import { insertTurn, turnRows } from "./turn-record.ts";
import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { reportLostReviews } from "./advisor-followup.ts";
import type { StoredEvent } from "./ingest.ts";
import { prioritizeContinuation, type ProviderSwitchIntent } from "./provider-switch-intent.ts";
import { TRANSFER_BUSY } from "./errors.ts";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound, one, type Fx } from "./errors.ts";
import { writeInteractionTimeline } from "./interaction-timeline.ts";
import type { InteractionRow, TurnRow } from "./rows.ts";
import { toInteraction } from "./ui-mappers.ts";
import { DISPATCHED, nextTurn, steerTarget, turnsOf } from "./turn-select.ts";
import { queryFamily } from "../diagnostics/query-context.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TurnStore {
  /**
   * A user's message as the next turn. With attachments: `input` is the prepared input (note + message) and the
   * attachments are bound to the turn in the same transaction (each only once).
   */
  enqueueTurn(input: {
    threadId: string;
    text: string;
    userId: string;
    clientRequestId: string;
    model?: string;
    effort?: string;
    serviceTier?: string;
    permissionMode?: string;
    input?: TurnRow["input"];
    providerSwitch?: ProviderSwitchIntent;
    linked?: { callId: string; hops: number };
  }): Fx<TurnRow & { reboundTurnIds?: string[] }>;
  /** A user turn with this client request id, if any (SendMessage idempotency across queue and steer). */
  turnByClientRequest(threadId: string, clientRequestId: string): Fx<TurnRow | undefined>;
  /** Records the turn's settings and the thread default at dispatch, before any later owner change. */
  setTurnSettings(
    turnId: string,
    settings: {
      model: string;
      effort: string;
      serviceTier?: string;
      permissionMode: string;
      threadPermissionMode: string;
    },
  ): Fx<void>;
  /** Oldest queued user turn of an idle, ready thread with no StartTurn in the outbox yet. */
  nextTurn(threadId: string): Fx<TurnRow | undefined>;
  runningTurn(threadId: string): Fx<TurnRow | undefined>;
  /** The worker may already run a dispatched turn before turn_started reaches the gateway. */
  steerTarget(threadId: string): Fx<TurnRow | undefined>;
  turnsOf(threadId: string, ids?: readonly string[]): Fx<ReadonlyArray<TurnRow>>;
  /** First task in the visible history, including the fork's inherited prefix. */
  titleInput(threadId: string): Fx<TurnRow | undefined>;
  /** Fails a queued or running turn and returns its source if the state changed. */
  failTurn(
    turnId: string,
    error: string,
    source: "platform" | "harness",
    code?: string,
  ): Fx<Pick<TurnRow, "thread_id" | "trigger"> | undefined>;
  /** Codex commands acknowledged before the current connection, still waiting for turn_started. */
  unstartedCodexTurns(
    workerId: string,
    journalId: string,
    epoch: bigint,
  ): Fx<readonly { id: string; thread_id: string; acked: string }[]>;
  /**
   * Ends running worker turns that no longer run on their worker (docs/durability.md, 3.4): the given turns,
   * including accepted starts from an earlier process when coldStartEpoch is set,
   * or every running turn of the worker's threads except `keep` (its Hello.running_turns). The turn ends as
   * interrupted by the system with the reason and the thread is idle again; its pending interactions expire and
   * its steers that did not join it are dropped (pump queues them). A late turn_finished from the worker (e.g. the
   * outcome its harness transcript records) still sets the real outcome.
   */
  endLostTurns(
    input: { workerId: string; reason: string } & (
      | { turnIds: readonly string[]; coldStartEpoch?: bigint }
      | { keep: readonly { threadId: string; turnId: string }[] }
    ),
  ): Fx<{
    turns: { threadId: string; turnId: string }[];
    interactions: ui.Interaction[];
    notices: StoredEvent[];
  }>;
}

const enqueueTurn = (
  sql: SqlClient.SqlClient,
  {
    threadId,
    text,
    userId,
    clientRequestId,
    model = "",
    effort = "",
    serviceTier = "",
    permissionMode = "",
    input,
    linked,
    providerSwitch,
  }: Parameters<TurnStore["enqueueTurn"]>[0],
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const attachments = input?.attachments ?? [];

      if (!text.trim() && attachments.length === 0 && !input?.quotes?.length)
        return yield* Effect.fail(new Invalid("message is empty"));

      // Serialize ordinal allocation and admission with queue edits and dispatch.
      const admission = yield* sql<{
        policy_paused_turn_id?: string | null;
        rewind_pending_id: string | null;
        transfer_pending_id: string | null;
      }>`
            SELECT ${isSqlite(sql) ? sql`policy_paused_turn_id,` : sql``} rewind_pending_id, transfer_pending_id FROM threads WHERE id = ${threadId} AND owner_user_id=${userId} ${rowLock(sql)}`;

      if (!admission[0]) return yield* Effect.fail(new NotFound("thread not found"));

      if (admission[0].rewind_pending_id)
        return yield* Effect.fail(new Invalid("This thread is rewinding. Wait for it to finish."));

      if (admission[0]?.transfer_pending_id) return yield* Effect.fail(new Invalid(TRANSFER_BUSY));
      const id = Bun.randomUUIDv7();

      const pause = !linked && input?.humanAuthored && admission[0].policy_paused_turn_id;
      const message = pause ? { ...input, policyResumeOf: pause } : (input ?? { text });

      const rows = yield* insertTurn(
        sql,
        sql`
                  INSERT INTO turns (id, thread_id, ordinal, trigger, author_user_id, client_request_id, input, model, effort, service_tier, permission_mode, linked_call_id, hops, provider_switch)
                  SELECT ${id}, ${threadId}, coalesce(max(ordinal), 0) + 1, ${linked ? "linked_agent" : "user"}, ${linked ? null : userId},
                         ${clientRequestId || null}, ${JSON.stringify(message)}, ${model}, ${effort}, ${serviceTier}, ${permissionMode}, ${linked?.callId ?? null}, ${linked?.hops ?? 0}, ${providerSwitch ? JSON.stringify(providerSwitch) : null}
                    FROM turns WHERE thread_id = ${threadId}
                  ON CONFLICT (thread_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING`,
      );

      if (!rows[0]) {
        return yield* one(
          yield* sql<TurnRow>`SELECT * FROM turns WHERE thread_id = ${threadId} AND client_request_id = ${clientRequestId}`.pipe(
            turnRows(sql),
          ),
          "turn",
        );
      }

      // Quota continuations reuse the original turn's files. Fresh owner messages bind their own.
      if (!providerSwitch?.continueTurnId) yield* bindTurnAttachments(sql, userId, threadId, id, attachments);

      // During quota or worker delays the first fresh owner message keeps its place.
      const firstResume =
        pause &&
        !(yield* sql`SELECT 1 FROM turns u
        WHERE u.thread_id=${threadId} AND u.id<>${id} AND u.status='queued' AND u.rewind_id IS NULL
          AND u.input->>'policyResumeOf'=${pause} LIMIT 1`).length;

      if (firstResume && input?.providerSelection)
        return yield* Effect.fail(
          new Invalid("A provider change is waiting in the paused queue. Remove it before sending a new message."),
        );

      if (firstResume || providerSwitch?.continueTurnId) {
        const reboundTurnIds = yield* prioritizeContinuation(sql, threadId, id, providerSwitch);

        const updated = yield* one(yield* sql<TurnRow>`SELECT * FROM turns WHERE id=${id}`.pipe(turnRows(sql)), "turn");

        return { ...updated, reboundTurnIds };
      }

      return rows[0];
    }),
  );

export function turnStore(sql: SqlClient.SqlClient): TurnStore {
  return {
    enqueueTurn: (request) => enqueueTurn(sql, request),

    turnByClientRequest: (threadId, clientRequestId) =>
      clientRequestId
        ? sql<TurnRow>`SELECT u.*, ${sql.literal(DISPATCHED)} AS dispatched FROM turns u
            WHERE u.thread_id = ${threadId} AND u.client_request_id = ${clientRequestId}`.pipe(
            turnRows(sql),
            Effect.map((rows) => rows[0]),
          )
        : Effect.succeed(undefined),

    setTurnSettings: (turnId, { model, effort, serviceTier = "", permissionMode, threadPermissionMode }) =>
      sql`UPDATE turns SET model = ${model}, effort = ${effort}, service_tier = ${serviceTier}, permission_mode = ${permissionMode},
          thread_permission_mode = ${threadPermissionMode} WHERE id = ${turnId}`.pipe(Effect.asVoid),

    nextTurn: (threadId) => nextTurn(sql, threadId),

    runningTurn: (threadId) =>
      sql<TurnRow>`SELECT * FROM turns WHERE thread_id = ${threadId} AND status = 'running' LIMIT 1`.pipe(
        turnRows(sql),
        Effect.map((rows) => rows[0]),
      ),

    steerTarget: (threadId) => steerTarget(sql, threadId),

    turnsOf: (threadId, ids) => turnsOf(sql, threadId, ids).pipe(queryFamily("turns.read")),

    titleInput: (threadId) =>
      sql<TurnRow>`
            SELECT u.* FROM (${forkChain(sql, threadId)}) c JOIN turns u ON u.thread_id = c.thread_id
             WHERE u.trigger IN ('user', 'goal', 'agent_bus')
               AND NOT EXISTS (SELECT 1 FROM thread_rewind_turns m JOIN thread_rewinds r ON r.id=m.rewind_id
                  WHERE m.turn_id=u.id AND r.completed_seq<=coalesce(c.upto_seq,(SELECT last_seq FROM threads WHERE id=${threadId}))
                    AND (r.restored_seq IS NULL OR r.restored_seq>coalesce(c.upto_seq,(SELECT last_seq FROM threads WHERE id=${threadId}))))
               AND COALESCE(u.input->>'message', u.input->>'text', '') <> ''
               AND (c.level = 0 OR (u.status <> 'queued' AND (c.upto_seq IS NULL OR u.last_seq <= c.upto_seq)))
             ORDER BY c.level DESC, u.ordinal LIMIT 1`.pipe(
        turnRows(sql),
        Effect.map((rows) => rows[0]),
      ),

    failTurn: (turnId, error, source, code) =>
      sql<Pick<TurnRow, "thread_id" | "trigger">>`
              UPDATE turns SET status = 'failed', error = ${error}, error_source = ${source}, error_code = ${code || null}, completed_at = ${databaseNow(sql)}
               WHERE id = ${turnId} AND status IN ('queued', 'running')
               RETURNING thread_id, trigger`.pipe(Effect.map((rows) => rows[0])),

    unstartedCodexTurns: (workerId, journalId, epoch) =>
      sql<{ id: string; thread_id: string; acked: string }>`
        SELECT u.id, u.thread_id, CAST(coalesce(j.acked_seq,0) AS TEXT) AS acked
        FROM threads t JOIN turns u ON u.thread_id=t.id JOIN worker_connections w ON w.worker_id=t.worker_id
        LEFT JOIN worker_journal_cursors j ON j.worker_id=w.worker_id AND j.thread_id=t.id AND j.journal_id=${journalId}
        WHERE t.worker_id=${workerId} AND w.epoch=${epoch} AND t.runtime='worker'
          AND u.status='queued' AND u.provider='codex' AND u.started_at IS NULL AND u.rewind_id IS NULL
          AND EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id AND c.turn_id=u.id
            AND c.worker_id=t.worker_id AND c.kind='startTurn' AND c.status='completed'
            AND c.delivered_epoch < w.epoch AND c.completed_at < w.connected_at)`,

    endLostTurns: (input) =>
      sql.withTransaction(
        Effect.gen(function* () {
          // Only ids that can be turns here (a malformed report must not fail the reconcile).
          const keep = "keep" in input ? input.keep.map((t) => t.turnId).filter((id) => UUID.test(id)) : [];
          const only = "turnIds" in input ? [...input.turnIds] : null;

          const lost =
            "turnIds" in input && input.coldStartEpoch !== undefined
              ? sql`u.status IN ('queued','running') AND u.provider='codex' AND u.rewind_id IS NULL
                AND EXISTS (SELECT 1 FROM worker_connections w WHERE w.worker_id=t.worker_id AND w.epoch=${input.coldStartEpoch})`
              : sql`u.status = 'running'`;

          const selected = sql`${only === null ? sql`` : sql`AND u.id IN (${uuidSet(sql, only)})`} AND u.id NOT IN (${uuidSet(sql, keep)})`;
          yield* sql`SELECT t.id FROM threads t WHERE t.worker_id = ${input.workerId} AND t.runtime = 'worker'
            AND EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND ${lost} ${selected})
            ORDER BY t.id ${rowLock(sql)}`;

          const turns = yield* sql<{ id: string; thread_id: string; trigger: string }>`
                  UPDATE turns AS u SET status = 'interrupted', interrupt_source = 'system', interrupt_reason = ${input.reason}, completed_at = ${databaseNow(sql)}
                    FROM threads t
                   WHERE t.id = u.thread_id AND t.worker_id = ${input.workerId} AND t.runtime = 'worker' AND ${lost}
                     ${selected}
                  RETURNING ${isSqlite(sql) ? sql`id,thread_id,trigger` : sql`u.id,u.thread_id,u.trigger`}`;

          if (turns.length === 0) return { turns: [], interactions: [], notices: [] };
          const ids = turns.map((t) => t.id);
          const threads = [...new Set(turns.map((t) => t.thread_id))];
          yield* sql`
                  UPDATE threads AS t SET status = 'idle'
                   WHERE t.id IN (${uuidSet(sql, threads)}) AND t.status IN ('running', 'waiting_input')
                     AND NOT EXISTS (SELECT 1 FROM turns r WHERE r.thread_id = t.id AND r.status = 'running')`;

          const interactions = yield* sql<InteractionRow>`
                  UPDATE interaction_requests SET status = 'expired', answered_at = ${databaseNow(sql)}
                   WHERE turn_id IN (${uuidSet(sql, ids)}) AND status = 'pending'
                     AND (question_call_id IS NULL OR question_wait)
                  RETURNING *`.pipe(interactionRows(sql));

          for (const row of interactions) yield* writeInteractionTimeline(sql, row);
          yield* sql`
                  UPDATE turn_steers SET status = 'dropped', reason = ${`the turn ended before the message could join it (${input.reason})`}, updated_at = ${databaseNow(sql)}
                   WHERE turn_id IN (${uuidSet(sql, ids)}) AND status IN ('pending', 'accepted')`;

          return {
            notices: yield* reportLostReviews(sql, turns),
            turns: turns.map((t) => ({ threadId: t.thread_id, turnId: t.id })),
            interactions: interactions.map(toInteraction),
          };
        }),
      ),
  };
}
