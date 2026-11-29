import { reportLostReviews } from "./advisor-followup.ts";
import type { StoredEvent } from "./ingest.ts";
import { prioritizeContinuation, type ProviderSwitchIntent } from "./provider-switch-intent.ts";
import { TRANSFER_BUSY } from "./errors.ts";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, one, type Fx } from "./errors.ts";
import { writeInteractionTimeline } from "./interaction-timeline.ts";
import type { InteractionRow, TurnRow } from "./rows.ts";
import { toInteraction } from "./ui-mappers.ts";
import { DISPATCHED, nextTurn, steerTarget, turnsOf } from "./turn-select.ts";
import { queryFamily } from "../diagnostics/query-context.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Match interaction decisions and ingest: thread before turn before request. */
function lockLostThreads(
  sql: SqlClient.SqlClient,
  workerId: string,
  only: readonly string[] | null,
  keep: readonly string[],
) {
  return sql`SELECT t.id FROM threads t WHERE t.worker_id = ${workerId}::uuid
    AND t.runtime = 'worker' AND EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id
      AND u.status = 'running' AND (${only}::uuid[] IS NULL OR u.id = ANY(${only}::uuid[]))
      AND NOT (u.id = ANY(${keep}::uuid[]))) ORDER BY t.id FOR UPDATE`;
}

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
  }): Fx<TurnRow>;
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
  /** A queued or running turn fails here (e.g. it could not start): the error, where it came from, its code. */
  failTurn(turnId: string, error: string, source: "platform" | "harness", code?: string): Fx<void>;
  /**
   * Ends running worker turns that no longer run on their worker (docs/durability.md, 3.4): the given turns,
   * or every running turn of the worker's threads except `keep` (its Hello.running_turns). The turn ends as
   * interrupted by the system with the reason and the thread is idle again; its pending interactions expire and
   * its steers that did not join it are dropped (pump queues them). A late turn_finished from the worker (e.g. the
   * outcome its harness transcript records) still sets the real outcome.
   */
  endLostTurns(
    input: { workerId: string; reason: string } & (
      | { turnIds: readonly string[] }
      | { keep: readonly { threadId: string; turnId: string }[] }
    ),
  ): Fx<{
    turns: { threadId: string; turnId: string }[];
    interactions: ui.Interaction[];
    notices: StoredEvent[];
  }>;
}

export function turnStore(sql: SqlClient.SqlClient): TurnStore {
  return {
    enqueueTurn: ({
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
    }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const attachments = input?.attachments ?? [];

          if (!text.trim() && attachments.length === 0 && !input?.quotes?.length)
            return yield* Effect.fail(new Invalid("message is empty"));

          // Serialize ordinal allocation and admission with queue edits and dispatch.
          const admission = yield* sql<{ rewind_pending_id: string | null; transfer_pending_id: string | null }>`
            SELECT rewind_pending_id, transfer_pending_id FROM threads WHERE id = ${threadId}::uuid FOR UPDATE`;

          if (admission[0]?.rewind_pending_id)
            return yield* Effect.fail(new Invalid("This thread is rewinding. Wait for it to finish."));

          if (admission[0]?.transfer_pending_id) return yield* Effect.fail(new Invalid(TRANSFER_BUSY));
          const id = Bun.randomUUIDv7();

          const rows = yield* sql<TurnRow>`
                  INSERT INTO turns (id, thread_id, ordinal, trigger, author_user_id, client_request_id, input, model, effort, service_tier, permission_mode, linked_call_id, hops, provider_switch)
                  SELECT ${id}::uuid, ${threadId}::uuid, coalesce(max(ordinal), 0) + 1, ${linked ? "linked_agent" : "user"}, ${linked ? null : userId}::uuid,
                         ${clientRequestId || null}, ${JSON.stringify(input ?? { text })}::jsonb, ${model}, ${effort}, ${serviceTier}, ${permissionMode}, ${linked?.callId ?? null}::uuid, ${linked?.hops ?? 0}, ${providerSwitch ? JSON.stringify(providerSwitch) : null}::jsonb
                    FROM turns WHERE thread_id = ${threadId}::uuid
                  ON CONFLICT (thread_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
                  RETURNING *`;

          if (!rows[0]) {
            return yield* one(
              yield* sql<TurnRow>`SELECT * FROM turns WHERE thread_id = ${threadId}::uuid AND client_request_id = ${clientRequestId}`,
              "turn",
            );
          }

          if (providerSwitch?.continueTurnId) yield* prioritizeContinuation(sql, threadId, id, providerSwitch);

          if (attachments.length > 0 && !providerSwitch?.continueTurnId) {
            // Each attachment goes with one message: a concurrent send of the same file fails here and rolls back.
            const bound = yield* sql`
                    UPDATE attachments SET thread_id = ${threadId}::uuid, turn_id = ${id}::uuid
                     WHERE id = ANY(${`{${attachments.map((a) => a.id).join(",")}}`}::uuid[]) AND owner_user_id = ${userId}::uuid AND thread_id IS NULL AND bot_id IS NULL
                    RETURNING id`;

            if (bound.length !== attachments.length)
              return yield* Effect.fail(new Invalid("an attachment was already sent with another message"));
          }

          return rows[0];
        }),
      ),

    turnByClientRequest: (threadId, clientRequestId) =>
      clientRequestId
        ? sql
            .unsafe<TurnRow>(
              `SELECT u.*, ${DISPATCHED} AS dispatched FROM turns u WHERE u.thread_id = $1::uuid AND u.client_request_id = $2`,
              [threadId, clientRequestId],
            )
            .pipe(Effect.map((rows) => rows[0]))
        : Effect.succeed(undefined),

    setTurnSettings: (turnId, { model, effort, serviceTier = "", permissionMode, threadPermissionMode }) =>
      sql`UPDATE turns SET model = ${model}, effort = ${effort}, service_tier = ${serviceTier}, permission_mode = ${permissionMode},
          thread_permission_mode = ${threadPermissionMode} WHERE id = ${turnId}::uuid`.pipe(Effect.asVoid),

    nextTurn: (threadId) => nextTurn(sql, threadId),

    runningTurn: (threadId) =>
      sql<TurnRow>`SELECT * FROM turns WHERE thread_id = ${threadId}::uuid AND status = 'running' LIMIT 1`.pipe(
        Effect.map((rows) => rows[0]),
      ),

    steerTarget: (threadId) => steerTarget(sql, threadId),

    turnsOf: (threadId, ids) => turnsOf(sql, threadId, ids).pipe(queryFamily("turns.read")),

    titleInput: (threadId) =>
      sql<TurnRow>`
            SELECT u.* FROM thread_fork_chain(${threadId}::uuid) c JOIN turns u ON u.thread_id = c.thread_id
             WHERE u.trigger IN ('user', 'goal', 'agent_bus')
               AND thread_turn_visible_at(u.id,coalesce(c.upto_seq,(SELECT last_seq FROM threads WHERE id=${threadId}::uuid)))
               AND COALESCE(u.input->>'message', u.input->>'text', '') <> ''
               AND (c.level = 0 OR (u.status <> 'queued' AND (c.upto_seq IS NULL OR u.last_seq <= c.upto_seq)))
             ORDER BY c.level DESC, u.ordinal LIMIT 1`.pipe(Effect.map((rows) => rows[0])),

    failTurn: (turnId, error, source, code) =>
      sql`
              UPDATE turns SET status = 'failed', error = ${error}, error_source = ${source}, error_code = ${code || null}, completed_at = now()
               WHERE id = ${turnId}::uuid AND status IN ('queued', 'running')`.pipe(Effect.asVoid),

    endLostTurns: (input) =>
      sql.withTransaction(
        Effect.gen(function* () {
          // Only ids that can be turns here (a malformed report must not fail the reconcile).
          const keep = "keep" in input ? input.keep.map((t) => t.turnId).filter((id) => UUID.test(id)) : [];
          const only = "turnIds" in input ? [...input.turnIds] : null;

          yield* lockLostThreads(sql, input.workerId, only, keep);

          const turns = yield* sql<{ id: string; thread_id: string; trigger: string }>`
                  UPDATE turns u SET status = 'interrupted', interrupt_source = 'system', interrupt_reason = ${input.reason}, completed_at = now()
                    FROM threads t
                   WHERE t.id = u.thread_id AND t.worker_id = ${input.workerId}::uuid AND t.runtime = 'worker' AND u.status = 'running'
                     AND (${only}::uuid[] IS NULL OR u.id = ANY(${only}::uuid[])) AND NOT (u.id = ANY(${keep}::uuid[]))
                  RETURNING u.id, u.thread_id, u.trigger`;

          if (turns.length === 0) return { turns: [], interactions: [], notices: [] };
          const ids = turns.map((t) => t.id);
          const threads = [...new Set(turns.map((t) => t.thread_id))];
          yield* sql`
                  UPDATE threads t SET status = 'idle'
                   WHERE t.id = ANY(${threads}::uuid[]) AND t.status IN ('running', 'waiting_input')
                     AND NOT EXISTS (SELECT 1 FROM turns r WHERE r.thread_id = t.id AND r.status = 'running')`;

          const interactions = yield* sql<InteractionRow>`
                  UPDATE interaction_requests SET status = 'expired', answered_at = now()
                   WHERE turn_id = ANY(${ids}::uuid[]) AND status = 'pending'
                     AND (question_call_id IS NULL OR question_wait)
                  RETURNING *`;

          for (const row of interactions) yield* writeInteractionTimeline(sql, row);
          yield* sql`
                  UPDATE turn_steers SET status = 'dropped', reason = ${`the turn ended before the message could join it (${input.reason})`}, updated_at = now()
                   WHERE turn_id = ANY(${ids}::uuid[]) AND status IN ('pending', 'accepted')`;

          return {
            notices: yield* reportLostReviews(sql, turns),
            turns: turns.map((t) => ({ threadId: t.thread_id, turnId: t.id })),
            interactions: interactions.map(toInteraction),
          };
        }),
      ),
  };
}
