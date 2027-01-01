import { rowLock, uuidSet } from "./storage-sql.ts";
import { confirmProviderContext, receivedProviderContext } from "./provider-context-delivery.ts";
import { resolveTurn } from "./ingest-turn.ts";
import { ingestEventFence } from "./module-ingest.ts";
import { recordMessageQuestions } from "./message-questions.ts";
import { queueAdvisorFollowup, reportUnansweredReview } from "./advisor-followup.ts";
import { TurnOutcome, UsageScope, type Command, type ThreadEvent, type ui } from "@canopy/contracts";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { ENDED, applyItemDeltaRun, applySideEffects, applySteer, insertEvent } from "./ingest-events.ts";
import { settleThread, stuckThread } from "./ingest-settle.ts";
import { applyShellInput } from "./shell-input.ts";
import { canonicalEventIds, storageEvent } from "./event-text.ts";
import { dataErrorCode, quarantineEvent } from "./event-quarantine.ts";
import { recoverPreviews } from "./preview-uploads.ts";
import { gatewayOwnedItem } from "./visuals.ts";
import { modelChangeEvent } from "./turn-model-change.ts";
import { queryFamily, queryMethods } from "../diagnostics/query-context.ts";
import { StoreHooks, type UsageLedger } from "./hooks.ts";
import {
  acknowledgeDeleted,
  acknowledgeEvents,
  eventUsage,
  visibleUsageEvent,
  historicalEvent,
  archivedEventAllowed,
  type IngestFallback,
  type IngestOutcome,
} from "./ingest-outcomes.ts";

/**
 * Writes worker events into the thread timeline (docs/transcript.md, "Zapis po stronie gateway").
 *
 * Per thread, in one transaction: lock the thread, drop events whose event_id is already stored,
 * assign seq, insert thread_events, apply side effects (provider thread id, turns, thread status,
 * item projection with the shared reducer) and remember the worker's journal cursor.
 * The caller acks the worker only after this commits.
 *
 * Background tasks (docs/execution.md, "Pobudka"): their items get the event's time as start and end when the worker
 * did not stamp them, and every end writes the note the agent gets (background_task_notes, once per task).
 *
 * settle() is the safety net behind every turn end (docs/durability.md, "Stany tury i wątku"): whatever the worker
 * reported, nothing of a finished turn stays open. It writes its fixes as gateway events (origin = gateway, the
 * audit reason in raw), so the UI applies them like any event.
 */

export { turnEnd } from "./ingest-events.ts";

export interface StoredEvent {
  readonly threadId: string;
  readonly seq: bigint;
  readonly event: ThreadEvent;
  readonly interaction?: ui.Interaction;
  readonly initialGoal?: Command | undefined;
  readonly projectTurnId?: string | undefined;
  readonly advisorFollowupTurnId?: string | undefined;
  readonly quotaTurnIds?: readonly string[] | undefined;
}

export interface IngestResult {
  /** Highest journal_seq per thread that is now persisted (duplicates included): EventAck. */
  readonly acks: ReadonlyMap<string, bigint>;
  /** Newly stored events, in timeline order, for live subscribers. */
  readonly stored: readonly StoredEvent[];
  readonly outcomes: readonly IngestOutcome[];
  /** Threads the gateway does not know: not acked, the worker keeps them. */
  readonly unknownThreads: readonly string[];
  /** Threads whose events could not be stored this time: not acked; retried independently of the link. */
  readonly failedThreads: readonly { threadId: string; error: SqlError.SqlError }[];
}

export interface SettleResult {
  /** Gateway events that closed items, in timeline order. */
  readonly stored: readonly StoredEvent[];
  /** The thread's status changed (back to idle). */
  readonly threadChanged: boolean;
}

function lockIngestThread(sql: SqlClient.SqlClient, threadId: string) {
  return sql<{
    last_seq: string;
    owner_user_id: string;
    archived_at: Date | null;
    deleted_at: Date | null;
    worker_id: string | null;
    rewind_pending_id: string | null;
    provider_binding_id: string | null;
  }>`SELECT CAST(last_seq AS TEXT) AS last_seq, owner_user_id, archived_at, deleted_at, worker_id,rewind_pending_id,provider_binding_id FROM threads WHERE id = ${threadId} ${rowLock(sql)}`;
}

function storedEventIds(sql: SqlClient.SqlClient, threadId: string, events: readonly ThreadEvent[]) {
  const ids = events.map((event) => event.eventId);

  return sql<{ event_id: string }>`SELECT event_id FROM thread_events
    WHERE thread_id = ${threadId} AND event_id IN (${uuidSet(sql, ids)})`.pipe(
    Effect.map((rows) => new Set(rows.map((row) => row.event_id))),
  );
}

type AppliedEvent = Effect.Success<ReturnType<typeof applySideEffects>>;

/** Derive extra timeline entries under the same journal lock, before acknowledging the worker. */
function appendWorkerEffects(
  sql: SqlClient.SqlClient,
  stored: StoredEvent[],
  event: ThreadEvent,
  seq: bigint,
  ownerId: string,
  applied: AppliedEvent,
  derive: boolean,
  projectTurnId?: string,
) {
  return Effect.gen(function* () {
    const { threadId } = event;
    const quotaTurnIds = applied?.quotaTurnIds;

    if (derive && event.body.case === "turnFinished" && event.body.value.outcome === TurnOutcome.COMPLETED)
      yield* StoreHooks.use((h) => h.enqueueThreadFinish(sql, ownerId, event.turnId));

    if (!derive || (event.body.case !== "itemCompleted" && applied?.trigger !== "advisor_review")) {
      stored.push({ threadId, seq, event, projectTurnId, quotaTurnIds, initialGoal: applied?.initialGoal });

      return seq;
    }

    const advisorFollowupTurnId = yield* queueAdvisorFollowup(sql, event, ownerId);
    stored.push({ threadId, seq, event, advisorFollowupTurnId, quotaTurnIds });

    const extra =
      applied?.trigger === "advisor_review"
        ? yield* reportUnansweredReview(sql, threadId, event.turnId, seq + 1n)
        : yield* recordMessageQuestions(sql, event, seq + 1n);

    if (extra) stored.push(extra);

    return extra?.seq ?? seq;
  });
}

/** Events that cannot advance a thread while a rewind is pending. */
const pausedByRewind = (event: ThreadEvent) =>
  event.body.case === "turnStarted" || event.body.case === "threadReady" || event.body.case === "goalState";

export const ingestThread = (
  sql: SqlClient.SqlClient,
  usage: UsageLedger,
  requestedWorker: string,
  journalId: string,
  requestedThread: string,
  originals: readonly ThreadEvent[],
  origin: "worker" | "gateway" = "worker",
  fallback?: IngestFallback,
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const workerId = requestedWorker.toLowerCase();
      const threadId = requestedThread.toLowerCase();
      const [thread] = yield* lockIngestThread(sql, threadId);

      if (!thread || thread.worker_id !== workerId) return undefined;

      const events = originals.map(canonicalEventIds);
      const sourceWorker = origin === "worker" ? { workerId, journalId, owner: thread.owner_user_id } : undefined;

      if (sourceWorker && events.some((event) => eventUsage(event)?.scope === UsageScope.TURN))
        yield* usage.lockOwner(sql, thread.owner_user_id);

      if (thread.deleted_at)
        return yield* acknowledgeDeleted(sql, usage, workerId, journalId, threadId, events, origin);
      const outcomes: IngestOutcome[] = [];
      let last = BigInt(thread.last_seq);
      const known = yield* storedEventIds(sql, threadId, events);
      const stored: StoredEvent[] = [];
      const received = new Set<string>();

      const recovery = thread.archived_at || thread.rewind_pending_id ? undefined : sourceWorker;

      const handoff = sourceWorker && thread.provider_binding_id;

      let deltaRun:
        | { itemId: string; field: number; turnId: string; lastSeq: bigint; events: ThreadEvent[] }
        | undefined;

      const flushDeltaRun = Effect.gen(function* () {
        if (!deltaRun) return;
        yield* applyItemDeltaRun(sql, threadId, deltaRun.lastSeq, deltaRun.events);
        deltaRun = undefined;
      });

      const fenced = yield* ingestEventFence(sql, thread.owner_user_id, threadId, events);

      for (const [index, incoming] of events.entries()) {
        if (known.has(incoming.eventId)) {
          if (sourceWorker && (incoming.body.case === "itemStarted" || incoming.body.case === "itemCompleted"))
            yield* recoverPreviews(sql, sourceWorker, threadId, incoming.eventId);

          continue;
        }

        known.add(incoming.eventId);

        const reservedItem = sourceWorker && (gatewayMediaEvent(incoming) || modelChangeEvent(incoming));

        const rejection =
          reservedItem || gatewayOwnedItem(incoming)
            ? { code: "23514", reason: "data_error" as const }
            : thread.archived_at && !(yield* archivedEventAllowed(sql, incoming))
              ? { code: "23514", reason: "archived_thread" as const }
              : fallback;

        const suppressed = fenced.suppressed(incoming) || Boolean(thread.rewind_pending_id && pausedByRewind(incoming));

        const source = rejection
          ? yield* quarantineEvent(sql, workerId, journalId, originals[index]!, rejection.code, rejection.reason)
          : storageEvent(incoming);

        const resolved = yield* resolveTurn(sql, threadId, source, !suppressed, recovery);
        const { event: sourceEvent, start, projectTurnId } = resolved;

        if (start) {
          yield* flushDeltaRun;
          yield* insertEvent(sql, threadId, ++last, start, "gateway");
          yield* applySideEffects(sql, threadId, last, start);
          stored.push({ threadId, seq: last, event: start });
        }

        const seq = ++last;

        if (sourceWorker && !rejection) yield* usage.account(sql, threadId, sourceEvent);

        const event =
          !rejection && fenced.historical(sourceEvent)
            ? historicalEvent(sourceEvent)
            : visibleUsageEvent(sourceEvent, suppressed);

        yield* insertEvent(sql, threadId, seq, event, rejection ? "gateway" : origin);

        const delta = !suppressed && event.body.case === "itemDelta" ? event.body.value : undefined;

        let applied: AppliedEvent;

        if (delta?.itemId) {
          if (
            !deltaRun ||
            deltaRun.itemId !== delta.itemId ||
            deltaRun.field !== delta.field ||
            deltaRun.turnId !== event.turnId
          ) {
            yield* flushDeltaRun;
            deltaRun = {
              itemId: delta.itemId,
              field: delta.field,
              turnId: event.turnId,
              lastSeq: seq,
              events: [event],
            };
          } else {
            deltaRun.lastSeq = seq;
            deltaRun.events.push(event);
          }
        } else {
          yield* flushDeltaRun;

          if (!suppressed) applied = yield* applySideEffects(sql, threadId, seq, event, sourceWorker);
        }

        if (!suppressed) yield* applySteer(sql, threadId, seq, event);

        if (!suppressed && event.body.case === "shellInputPrepared")
          yield* applyShellInput(sql, threadId, event.body.value);

        if (handoff && !rejection && !suppressed && receivedProviderContext(event)) received.add(event.turnId);

        last = yield* appendWorkerEffects(
          sql,
          stored,
          event,
          seq,
          thread.owner_user_id,
          applied,
          !suppressed && origin === "worker",
          projectTurnId,
        );

        if (rejection) outcomes.push({ threadId, kind: "quarantined", reason: rejection.reason, count: 1 });
      }

      yield* flushDeltaRun;

      if (handoff && received.size) yield* confirmProviderContext(sql, threadId, received);
      yield* sql`UPDATE threads SET last_seq = ${last} WHERE id = ${threadId}`;
      const ack = yield* acknowledgeEvents(sql, workerId, journalId, threadId, events);

      return { ack, stored, outcomes };
    }),
  );

export class Ingest extends Context.Service<
  Ingest,
  {
    ingest(
      workerId: string,
      journalId: string,
      events: readonly ThreadEvent[],
      fallback?: IngestFallback,
    ): Effect.Effect<IngestResult, SqlError.SqlError>;
    /**
     * Closes what a finished turn left open (docs/durability.md, "Stany tury i wątku"): items still in progress in a
     * finished turn (or outside any turn while none runs) end as interrupted, except background tasks and the
     * commands they continue; the thread goes back to idle when nothing runs (a running or waiting thread without a
     * running turn, an interrupted one, a failed one that has a provider thread). `staleSeconds` (sweep): only a
     * thread unchanged that long counts as running without a turn (a turn_started may still be on its way).
     */
    settle(
      threadId: string,
      reason: string,
      options?: { staleSeconds?: number },
    ): Effect.Effect<SettleResult, SqlError.SqlError>;
    /** Threads settle() would change (the sweep). */
    unsettledThreads(staleSeconds: number): Effect.Effect<readonly string[], SqlError.SqlError>;
  }
>()("canopy/gateway/Ingest") {
  static readonly layer = Layer.effect(
    Ingest,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const hooks = yield* StoreHooks;
      const { usage } = hooks;

      return Ingest.of(
        queryMethods("ingest.events", {
          settle: Effect.fn("Ingest.settle")((threadId: string, reason: string, options?: { staleSeconds?: number }) =>
            settleThread(sql, threadId, reason, options?.staleSeconds ?? 0),
          ),
          unsettledThreads: Effect.fn("Ingest.unsettledThreads")(function* (staleSeconds: number) {
            const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM threads t
       WHERE t.archived_at IS NULL AND (
         ${stuckThread(sql, staleSeconds)}
         OR EXISTS (SELECT 1 FROM thread_items i LEFT JOIN turns u ON u.id = i.turn_id
                     WHERE i.thread_id = t.id AND i.status = 'in_progress' AND i.type NOT IN ('background_task', 'interaction_prompt')
                       AND (u.status IN ${sql.in(ENDED)}
                            OR (i.turn_id IS NULL AND NOT EXISTS (SELECT 1 FROM turns r WHERE r.thread_id = t.id AND r.status = 'running')))
                       AND NOT EXISTS (SELECT 1 FROM thread_items b
                                        WHERE b.thread_id = i.thread_id AND b.type = 'background_task' AND b.status = 'in_progress'
                                          AND b.content->'backgroundTask'->>'sourceItemId' = i.item_id))
         OR EXISTS (SELECT 1 FROM turn_steers s JOIN turns u ON u.id = s.turn_id
                     WHERE s.thread_id = t.id AND s.status IN ('pending', 'accepted', 'dropped') AND u.status IN ${sql.in(ENDED)})
         OR EXISTS (SELECT 1 FROM interaction_requests q JOIN turns u ON u.id = q.turn_id
                     WHERE q.thread_id = t.id AND q.status = 'pending' AND q.question_call_id IS NULL AND u.status IN ${sql.in(ENDED)}))
       ORDER BY t.id`;

            return rows.map((r) => r.id);
          }),
          ingest: Effect.fn("Ingest.ingest")(function* (
            workerId: string,
            journalId: string,
            events: readonly ThreadEvent[],
            fallback?: IngestFallback,
          ) {
            const byThread = new Map<string, ThreadEvent[]>();

            for (const event of [...events].sort((a, b) =>
              a.journalSeq < b.journalSeq ? -1 : a.journalSeq > b.journalSeq ? 1 : 0,
            )) {
              const threadId = event.threadId.toLowerCase();
              const group = byThread.get(threadId) ?? [];
              group.push(event);
              byThread.set(threadId, group);
            }

            const acks = new Map<string, bigint>();
            const stored: StoredEvent[] = [];
            const outcomes: IngestOutcome[] = [];
            const unknownThreads: string[] = [];
            const failedThreads: { threadId: string; error: SqlError.SqlError }[] = [];

            for (const [threadId, threadEvents] of byThread) {
              // Isolate data exceptions; other failures keep the thread unacked for redelivery.
              const result = yield* ingestThread(
                sql,
                usage,
                workerId,
                journalId,
                threadId,
                threadEvents,
                "worker",
                fallback,
              ).pipe(
                Effect.catchTag("SqlError", (error) =>
                  dataErrorCode(error)
                    ? isolateDataErrors(sql, usage, workerId, journalId, threadId, threadEvents)
                    : Effect.fail(error),
                ),
                Effect.catchTag("SqlError", (error) => Effect.sync(() => void failedThreads.push({ threadId, error }))),
                Effect.provideService(StoreHooks, hooks),
              );

              if (result === undefined && failedThreads.some((f) => f.threadId === threadId)) continue;

              if (!result) {
                unknownThreads.push(...new Set(threadEvents.map((e) => e.threadId)));
                continue;
              }

              // Acknowledge each original journal key only through its own last committed event.
              // Events within the group are in increasing journal sequence.
              for (const event of threadEvents) acks.set(event.threadId, event.journalSeq);
              stored.push(...result.stored);
              outcomes.push(...result.outcomes);
            }

            return { acks, stored, outcomes, unknownThreads, failedThreads };
          }, queryFamily("ingest.events")),
        }),
      );
    }),
  );
}

/** Slow path only: isolate bad events with savepoints, then commit originals, markers and cursor together. */
const isolateDataErrors = (
  sql: SqlClient.SqlClient,
  usage: UsageLedger,
  workerId: string,
  journalId: string,
  threadId: string,
  events: readonly ThreadEvent[],
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      if (events.some((event) => eventUsage(event)?.scope === UsageScope.TURN)) {
        const owner = (yield* sql<{ owner_user_id: string }>`SELECT owner_user_id FROM threads
          WHERE id=${threadId} ${rowLock(sql)}`)[0];

        if (owner) yield* usage.lockOwner(sql, owner.owner_user_id);
      }

      const stored: StoredEvent[] = [];
      const outcomes: IngestOutcome[] = [];
      let ack = 0n;

      for (const event of events) {
        const result = yield* ingestThread(sql, usage, workerId, journalId, threadId, [event]).pipe(
          Effect.catchTag("SqlError", (error) => {
            const code = dataErrorCode(error);

            if (!code) return Effect.fail(error);

            return Effect.gen(function* () {
              const saved = yield* ingestThread(sql, usage, workerId, journalId, threadId, [event], "worker", {
                code,
                reason: "data_error",
              });

              yield* sql.afterCommit(
                Effect.logWarning("Worker event quarantined", {
                  workerId,
                  threadId,
                  eventId: event.eventId,
                  journalSeq: String(event.journalSeq),
                  sqlstate: code,
                }),
              );

              return saved;
            });
          }),
        );

        if (!result) return undefined;

        if (result.ack > ack) ack = result.ack;
        stored.push(...result.stored);
        outcomes.push(...result.outcomes);
      }

      return { ack, stored, outcomes };
    }),
  );

/** Gateway-owned media cannot be created or amended by worker transcript events. */
function gatewayMediaEvent(event: ThreadEvent): boolean {
  if (event.body.case === "itemDelta") return publishedMediaId(event.body.value.itemId);

  if (event.body.case !== "itemStarted" && event.body.case !== "itemCompleted") return false;
  const item = event.body.value.item;
  const content = item?.content;

  return Boolean(
    (content?.case === "agentMessage" && (content.value.images.length > 0 || content.value.imageError)) ||
    content?.case === "imageGallery" ||
    content?.case === "publishedVideo" ||
    content?.case === "pluginProposal" ||
    (item && publishedMediaId(item.itemId)),
  );
}

function publishedMediaId(itemId: string): boolean {
  return (
    itemId.startsWith("gallery-") || itemId.startsWith("published-video-") || itemId.startsWith("plugin-proposal-")
  );
}
