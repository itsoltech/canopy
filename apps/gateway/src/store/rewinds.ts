import { placementThreadColumns } from "./thread-placement-query.ts";
import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { rewindRows, type RewindRow } from "./rewind-record.ts";

export type { RewindRow } from "./rewind-record.ts";

import { threadRows } from "./thread-record.ts";
import { create, fromJson, type MessageInitShape } from "@bufbuild/protobuf";
import { RewindThreadSchema, ui, type Command } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound, one, type Fx } from "./errors.ts";
import type { ThreadStore } from "./threads-store.ts";
import type { OutboxStore } from "./outbox.ts";
import { SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "./thread-sandbox.ts";
import type { ThreadRow } from "./rows.ts";
import { currentRewindBinding, rewindTarget, type RewindTarget } from "./rewind-target.ts";
import { rewindDraft } from "./rewind-draft.ts";
import { completeRewind } from "./rewind-result.ts";
import { rewindBoundaries } from "./rewind-boundaries.ts";

export const rewindResponse = (row: RewindRow) =>
  create(ui.ThreadRewindResponseSchema, {
    rewindId: row.id,
    status: row.status,
    error: row.error ?? "",
    draft: row.status === "completed" && row.draft ? fromJson(ui.TurnSchema, row.draft) : undefined,
  });

export function rewindCommand(
  point: RewindTarget,
  spec: ReturnType<ThreadStore["threadSpec"]>,
  generation = spec.providerBindingId,
) {
  return create(RewindThreadSchema, {
    thread: applyRewindBinding(spec, point.replacementBinding, point.prefixSessionId, generation),
    expectedProviderBindingId: point.sourceBinding.generation,
    sourceProviderThreadId: point.prefixSessionId,
    afterProviderTurnRef: point.previous?.provider_turn_ref ?? "",
    beforeProviderTurnRef: point.beforeProviderTurnRef,
    empty: !point.previous,
    checkpointId: point.target.id,
    checkpointSessionId: point.target.provider_session_id ?? point.thread.provider_thread_id ?? "",
    cancelledTurnIds: point.suffix.map((turn) => turn.id),
  });
}

function applyRewindBinding(
  spec: ReturnType<ThreadStore["threadSpec"]>,
  binding: RewindRow["source_binding"],
  sessionId: string,
  generation = spec.providerBindingId,
) {
  return binding
    ? {
        ...spec,
        provider: providerOf(binding.provider),
        providerProfileId: binding.profileId === "native" ? "" : binding.profileId,
        providerThreadId: sessionId,
        providerBindingId: generation,
        model: binding.model,
        serviceTier: binding.serviceTier,
      }
    : spec;
}

/** Intent and outbox share the admission transaction; worker ACK and supersession share the result transaction. */
export function rewindStore(sql: SqlClient.SqlClient, store: () => ThreadStore & OutboxStore) {
  const owned = (owner: string, thread: string, id: string): Fx<RewindRow> =>
    sql<RewindRow>`SELECT r.* FROM thread_rewinds r JOIN threads t ON t.id=r.thread_id
      WHERE r.id=${id} AND r.thread_id=${thread} AND t.owner_user_id=${owner}`.pipe(
      rewindRows(sql),
      Effect.flatMap((rows) => (rows[0] ? Effect.succeed(rows[0]) : Effect.fail(new NotFound("rewind not found")))),
    );

  const enqueue = (
    worker: string,
    thread: string,
    commandId: string,
    value: MessageInitShape<typeof RewindThreadSchema>,
  ) =>
    store().enqueueCommand({
      workerId: worker,
      threadId: thread,
      ttlSeconds: 30 * 86400,
      command: { commandId, kind: { case: "rewindThread", value } },
    });

  return {
    prepareRewind: (owner: string, thread: string, turn: string, supportsBefore = false) =>
      sql.withTransaction(rewindTarget(sql, owner, thread, turn, supportsBefore)),
    rewindOperation: owned,
    beginRewind: (
      owner: string,
      request: ui.ThreadRewindRequest,
      supportsBefore = false,
    ): Fx<{ operation: RewindRow; command?: Command; worker: string }> =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!request.clientRequestId || request.clientRequestId.length > 200)
            return yield* Effect.fail(new Invalid("A rewind request needs a client request id."));

          // Ownership precedes idempotency so another owner cannot learn an operation's outcome.
          const lock = yield* sql`SELECT id FROM threads WHERE id=${request.threadId}
          AND owner_user_id=${owner} AND deleted_at IS NULL ${rowLock(sql, sql`FOR UPDATE`)}`;

          if (!lock.length) return yield* Effect.fail(new NotFound("thread not found"));

          const existing = (yield* sql<RewindRow>`SELECT * FROM thread_rewinds WHERE thread_id=${request.threadId}
          AND client_request_id=${request.clientRequestId}`.pipe(rewindRows(sql)))[0];

          if (existing) {
            if (existing.turn_id !== request.turnId.toLowerCase())
              return yield* Effect.fail(new Invalid("This rewind request belongs to another message."));

            return { operation: existing, worker: "" };
          }

          const point = yield* rewindTarget(sql, owner, request.threadId, request.turnId, supportsBefore);

          if (threadSandbox(point.thread)) return yield* Effect.fail(new Invalid(SANDBOX_DERIVATION_UNAVAILABLE));

          if (request.restoreFiles && point.filesUnavailable)
            return yield* Effect.fail(new Invalid(`${point.filesUnavailable} Choose conversation only.`));

          if (point.thread.rewind_pending_id)
            return yield* Effect.fail(new Invalid("This thread is already rewinding."));

          if (point.running && !request.stopRunning)
            return yield* Effect.fail(new Invalid("Stop the agent before editing, or choose Stop and edit."));
          const id = Bun.randomUUIDv7();
          const commandId = Bun.randomUUIDv7();
          const draft = yield* rewindDraft(sql, owner, point.target);

          const operation = (yield* sql<RewindRow>`INSERT INTO thread_rewinds
          (id,thread_id,owner_user_id,turn_id,client_request_id,source_provider_thread_id,source_binding,replacement_binding,command_id,restore_files,draft)
          VALUES(${id},${point.thread.id},${point.thread.owner_user_id},${point.target.id},${request.clientRequestId},
            ${point.thread.provider_thread_id},${JSON.stringify(point.sourceBinding)},${JSON.stringify({ ...point.replacementBinding, generation: commandId })},${commandId},${request.restoreFiles},${JSON.stringify(draft)}) RETURNING *`.pipe(
            rewindRows(sql),
          ))[0];

          if (!operation) return yield* Effect.fail(new Invalid("Could not save the rewind."));
          yield* sql`INSERT INTO thread_rewind_turns(rewind_id,turn_id)
          SELECT ${id},id FROM turns WHERE id IN (${uuidSet(
            sql,
            point.suffix.map((turn) => turn.id),
          )})`;
          yield* cancelRewindWork(sql, request.threadId);
          yield* sql`UPDATE threads SET rewind_pending_id=${id} WHERE id=${request.threadId}`;

          const command = yield* enqueue(point.thread.worker_id ?? "", point.thread.id, commandId, {
            ...rewindCommand(point, store().threadSpec(yield* store().thread(request.threadId)), commandId),
            restoreFiles: request.restoreFiles,
          });

          return { operation, command, worker: point.thread.worker_id ?? "" };
        }),
      ),
    beginRestoreRewind: (owner: string, thread: string, id: string): Fx<{ command?: Command; worker: string }> =>
      sql.withTransaction(
        Effect.gen(function* () {
          const current = (yield* sql<ThreadRow>`SELECT ${placementThreadColumns(sql)}
          FROM threads s WHERE id=${thread} AND owner_user_id=${owner} AND archived_at IS NULL AND deleted_at IS NULL ${rowLock(sql, sql`FOR UPDATE`)}`.pipe(
            threadRows(sql),
          ))[0];

          if (!current?.worker_id) return yield* Effect.fail(new NotFound("thread not found"));

          if (threadSandbox(current)) return yield* Effect.fail(new Invalid(SANDBOX_DERIVATION_UNAVAILABLE));
          const row = yield* owned(owner, thread, id);

          if (row.status === "restored" || row.status === "restoring") return { worker: current.worker_id };

          if (
            row.status !== "completed" ||
            current.rewind_pending_id ||
            row.replacement_provider_thread_id !== current.provider_thread_id ||
            (row.replacement_binding?.generation ?? "") !== (current.provider_binding_id ?? "")
          )
            return yield* Effect.fail(new Invalid("This rewind cannot be undone now."));

          yield* restoreBoundaries(sql, thread, id, row.turn_id);
          const commandId = Bun.randomUUIDv7();
          // Older rewind receipts predate per-provider sessions. The active session and generation match,
          // and no later transfer moved it, so both sides of that receipt belong to the same local profile.
          const source = row.source_binding ?? currentRewindBinding(current);
          yield* sql`UPDATE thread_rewinds SET status='restoring',command_id=${commandId},
            source_binding=coalesce(source_binding,${JSON.stringify(source)}),
            replacement_binding=coalesce(replacement_binding,${JSON.stringify(source)}) WHERE id=${id}`;
          yield* sql`UPDATE threads SET rewind_pending_id=${row.id} WHERE id=${current.id}`;
          const spec = store().threadSpec(yield* store().thread(thread));

          return {
            worker: current.worker_id,
            command: yield* enqueue(current.worker_id, current.id, commandId, {
              thread: applyRewindBinding(spec, source, row.source_provider_thread_id, commandId),
              expectedProviderBindingId: current.provider_binding_id ?? "",
              restoreProviderThreadId: row.source_provider_thread_id,
            }),
          };
        }),
      ),
    completeRewind: (commandId: string, result: Parameters<typeof completeRewind>[2]) =>
      completeRewind(sql, commandId, result),
  };
}

const restoreBoundaries = (sql: SqlClient.SqlClient, thread: string, id: string, turn: string) =>
  Effect.gen(function* () {
    const target = yield* one(
      yield* sql<{
        ordinal: number;
      }>`SELECT ordinal FROM turns WHERE id=${turn} AND thread_id=${thread}`,
      "turn",
    );

    yield* rewindBoundaries(sql, thread, target.ordinal);

    const later = yield* sql`SELECT id FROM turns WHERE thread_id=${thread} AND rewind_id IS NULL
          AND ordinal>=(SELECT ordinal FROM turns WHERE id=${turn})`;

    const newer = yield* sql`SELECT id FROM thread_rewinds WHERE thread_id=${thread} AND status='completed'
          AND created_at>(SELECT created_at FROM thread_rewinds WHERE id=${id})`;

    if (later.length || newer.length)
      return yield* Effect.fail(new Invalid("Undo is available before another turn or rewind starts."));

    const moved = yield* sql`SELECT 1 FROM thread_transfers m JOIN thread_rewinds r ON r.id=${id}
            WHERE ${isSqlite(sql) ? sql`EXISTS(SELECT 1 FROM thread_transfers_committed_family f WHERE f.id=m.id AND f.value=r.thread_id)` : sql`r.thread_id=ANY(m.family)`} AND m.created_at>r.created_at AND m.state IN ('committed','done')`;

    if (moved.length)
      return yield* Effect.fail(new Invalid("The original rewind session stayed on the previous worker."));
  });

const cancelRewindWork = (sql: SqlClient.SqlClient, thread: string) =>
  Effect.gen(function* () {
    yield* sql`UPDATE worker_commands SET status='failed',completed_at=${databaseNow(sql)},
      result='{"ok":false,"errorCode":"MESSAGE_REWOUND"}'
      WHERE thread_id=${thread} AND kind IN ('startTurn','steerTurn') AND status IN ('pending','delivered')`;
    yield* sql`UPDATE turns SET status='cancelled',completed_at=${databaseNow(sql)} WHERE thread_id=${thread} AND status='queued'`;
    yield* sql`UPDATE turn_steers SET status='failed',reason='Message rewound',updated_at=${databaseNow(sql)}
    WHERE thread_id=${thread} AND status IN ('pending','accepted','dropped')`;
    yield* sql`UPDATE interaction_requests SET status='expired',answered_at=${databaseNow(sql)}
    WHERE thread_id=${thread} AND status='pending'`;
    yield* sql`UPDATE interaction_requests SET answer_delivery='cancelled'
    WHERE thread_id=${thread} AND answer_delivery IN ('pending','consumed')`;
    yield* sql`UPDATE background_task_notes SET status='cancelled',steer_id=NULL,reason='Message rewound',updated_at=${databaseNow(sql)}
    WHERE thread_id=${thread} AND status IN ('waiting','steering')`;
    yield* sql`UPDATE pr_check_notes SET status='cancelled',steer_id=NULL,reason='Message rewound',updated_at=${databaseNow(sql)}
    WHERE thread_id=${thread} AND status IN ('waiting','steering')`;
    yield* sql`UPDATE agent_bus_calls SET notify_status='cancelled' WHERE (source_thread_id=${thread} OR
      target_turn_id IN (SELECT id FROM turns WHERE thread_id=${thread} AND status IN ('running','cancelled')))
    AND notify_status IN ('pending','steering')`;
  });

export type RewindStore = ReturnType<typeof rewindStore>;
