import { rowLock, uuidSet } from "./storage-sql.ts";
import { waitDeadline } from "./bus-messages.ts";
import { LOCAL_START_SOURCE } from "./thread-starts.ts";
import { jsonRows } from "../sql-values.ts";
import { type JsonValue } from "@bufbuild/protobuf";
import {
  type AgentBusArgs,
  type AgentBusToolName,
  type BusFacts,
  type InteractionFacts,
  type ScheduleFacts,
  type SpawnTarget,
  type ThreadNode,
} from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { Invalid, type ThreadRow, type TurnRow } from "./store.ts";
import { recordBusCall } from "./bus-call-record.ts";

import { type BusCallRow, type CallSource, type Fx } from "./agent-bus-types.ts";
import {
  busContextTurn,
  busHops,
  callerMode,
  consumeNotifications,
  isUuid,
  node,
  nodeColumns,
  type ThreadNodeRow,
  thread,
  turnRef,
} from "./agent-bus-queries.ts";

export interface BusCallStore {
  /** Serialize the returned snapshot and its durable observation with input delivery. */
  observe<A, E, R>(recipient: string, read: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R>;
  beginWait(source: CallSource, args: AgentBusArgs["wait_threads"]): Fx<Date>;
  storedCall(callId: string): Fx<BusCallRow | undefined>;
  contextTurn(threadId: string): Fx<TurnRow | undefined>;
  /** Loads the caller, the addressed threads and the counts `authorizeBusCall` needs. */
  facts(input: {
    source: CallSource;
    targetIds: readonly string[];
    tool?: AgentBusToolName;
    /** spawn_thread: where the new thread runs (resolveSpawnTarget), for the fork rule. */
    spawnTarget?: SpawnTarget;
    interactionId?: string;
    scheduleId?: string;
    /** schedule_*: the thread whose active schedules count against the limit. */
    scheduleThreadId?: string;
  }): Fx<{ caller: ThreadRow; facts: BusFacts }>;
  /** A call that started nothing (reads, refusals, interrupts): stored with its result for idempotency. */
  recordCall(input: {
    source: CallSource;
    tool: string;
    args: unknown;
    ok: boolean;
    result?: JsonValue;
    error?: string;
    observedTurnIds?: readonly string[];
  }): Fx<void>;
  /** The caller explicitly stopped caring about a target, before interrupting it. */
  supersedeNotifications(callerId: string, targetId: string): Fx<void>;
}

function beginWait(sql: SqlClient.SqlClient, source: CallSource, args: AgentBusArgs["wait_threads"]) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`SELECT id FROM threads WHERE id = ${source.threadId} ${rowLock(sql)}`;
      yield* sql`INSERT INTO agent_bus_calls (id, source_thread_id, source_turn_id, source_item_id, tool, arguments, status)
        VALUES (${source.callId}, ${source.threadId}, ${turnRef(sql, source)}, ${source.itemId || null},
          'wait_threads', ${JSON.stringify(args)}, 'requested') ON CONFLICT (id) DO NOTHING`;

      const rows = yield* sql<{
        deadline: Date | string;
      }>`SELECT ${waitDeadline(sql)} AS deadline FROM agent_bus_calls c WHERE c.id = ${source.callId} AND c.source_thread_id=${source.threadId} AND c.tool='wait_threads'`;

      if (!rows[0]) return yield* Effect.fail(new Invalid("Call not found"));

      return new Date(rows[0].deadline);
    }),
  );
}

export function busCallStore(sql: SqlClient.SqlClient): BusCallStore {
  const store: BusCallStore = {
    observe: (recipient, read) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT id FROM threads WHERE id = ${recipient} ${rowLock(sql)}`;

          return yield* read;
        }),
      ),
    beginWait: (source, args) => beginWait(sql, source, args),
    storedCall: (callId) =>
      isUuid(callId)
        ? sql<BusCallRow>`SELECT * FROM agent_bus_calls WHERE id = ${callId.toLowerCase()}`.pipe(
            Effect.map(jsonRows(sql, "result")),
            Effect.map((rows) => rows[0] && { ...rows[0], notify: Boolean(rows[0].notify) }),
          )
        : Effect.succeed(undefined),
    contextTurn: (threadId) => busContextTurn(sql, threadId),

    facts: ({ source, targetIds, tool, spawnTarget, interactionId, scheduleId, scheduleThreadId }) =>
      Effect.gen(function* () {
        const caller = yield* thread(sql, source.threadId);
        const callerHops = yield* busHops(sql, source);
        const targets = new Map<string, ThreadNode>();

        const ids = [...new Set(targetIds)].filter(isUuid);

        const matchAudience =
          tool && ["send_message", "wait_threads", "schedule_wakeup", "schedule_recurring"].includes(tool);

        const addressed = ids.length
          ? yield* sql<ThreadNodeRow>`SELECT ${sql.literal(nodeColumns)}
             ${tool === "wait_threads" ? sql`, (${sql.literal(LOCAL_START_SOURCE)}) AS started_by_thread_id` : sql``}
             FROM threads t WHERE id IN (${uuidSet(
               sql,
               ids.map((id) => id.toLowerCase()),
             )})
             AND deleted_at IS NULL AND owner_user_id=${caller.owner_user_id}
             ${caller.memory_audience || matchAudience ? sql`AND memory_audience=${caller.memory_audience ?? ""}` : sql``}`
          : [];

        const byId = new Map(addressed.map((row) => [row.id, node(row)]));

        for (const id of ids) {
          const target = byId.get(id.toLowerCase());

          if (target) targets.set(id, target);
        }

        const [counts] = yield* threadTreeCounts(sql, caller);

        let interaction: InteractionFacts | undefined;

        if (interactionId && isUuid(interactionId)) {
          const rows = yield* sql<{
            id: string;
            thread_id: string;
            kind: InteractionFacts["kind"];
            routed_to: InteractionFacts["routedTo"];
            status: string;
          }>`
                SELECT i.id, i.thread_id, i.kind, i.routed_to, i.status FROM interaction_requests i
                JOIN threads t ON t.id=i.thread_id AND t.owner_user_id=${caller.owner_user_id} AND t.memory_audience=${caller.memory_audience}
                WHERE i.id=${interactionId}`;

          const row = rows[0];

          if (row) {
            interaction = {
              id: row.id,
              threadId: row.thread_id,
              kind: row.kind,
              routedTo: row.routed_to,
              status: row.status,
            };

            const owner = yield* sql.unsafe<ThreadNodeRow>(`SELECT ${nodeColumns} FROM threads WHERE id=$1`, [
              row.thread_id,
            ]);

            if (owner[0]) targets.set(row.thread_id, node(owner[0]));
          }
        }

        let schedule: ScheduleFacts | undefined;

        if (scheduleId && isUuid(scheduleId)) {
          const rows = yield* sql<{ id: string; thread_id: string }>`
                SELECT s.id, s.thread_id FROM schedules s JOIN threads t ON t.id=s.thread_id
                WHERE s.id=${scheduleId} AND t.owner_user_id=${caller.owner_user_id} AND t.memory_audience=${caller.memory_audience} AND s.status IN ('active', 'paused')`;

          if (rows[0]) {
            schedule = { id: rows[0].id, threadId: rows[0].thread_id };

            const owner = yield* sql.unsafe<ThreadNodeRow>(`SELECT ${nodeColumns} FROM threads WHERE id=$1`, [
              rows[0].thread_id,
            ]);

            if (owner[0]) targets.set(owner[0].id, node(owner[0]));
          }
        }

        const scheduleCount =
          scheduleThreadId && isUuid(scheduleThreadId)
            ? (yield* sql<{ n: number }>`
                    SELECT CAST(count(*) AS INTEGER) AS n FROM schedules WHERE thread_id = ${scheduleThreadId} AND status IN ('active', 'paused')`)[0]
                ?.n
            : undefined;

        const facts: BusFacts = {
          caller: node(caller),
          callerRestricted: Boolean(caller.memory_audience),
          callerHops,
          targets,
          callerChildren: counts?.children ?? 0,
          activeInTree: counts?.active ?? 0,
          callerPermissionMode: yield* callerMode(sql, source, caller),
          ...(spawnTarget && {
            spawnProvider: spawnTarget.harness,
            spawnInstance: spawnTarget.instance || "native",
          }),
          ...(interaction && { interaction }),
          ...(schedule && { schedule }),
          ...(scheduleCount !== undefined && { targetSchedules: scheduleCount }),
          now: new Date(),
        };

        return { caller, facts };
      }),

    recordCall: (input) => recordBusCall(sql, input),

    supersedeNotifications: (callerId, targetId) =>
      sql.withTransaction(consumeNotifications(sql, callerId, "superseded", { targetId })),
  };

  return store;
}

const threadTreeCounts = (sql: SqlClient.SqlClient, caller: ThreadRow) => sql<{ children: number; active: number }>`
  SELECT (SELECT CAST(count(*) AS INTEGER) FROM threads c WHERE c.parent_thread_id = ${caller.id}
    AND c.archived_at IS NULL AND c.deleted_at IS NULL) AS children,
    (SELECT CAST(count(*) AS INTEGER) FROM threads t WHERE t.root_thread_id = ${caller.root_thread_id}
      AND t.archived_at IS NULL AND t.deleted_at IS NULL
      AND (t.status IN ('creating', 'running', 'waiting_input')
        OR EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued'))) AS active`;
