import { sendBusMessage } from "./bus-send.ts";
import type { MessageFileTransfer } from "./image-publications.ts";
import { checkCheckoutAvailable } from "./checkout-commands.ts";
import { databaseNow, rowLock, uuidSet, isSqlite } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { requireAcpInstance } from "./acp-instances.ts";
import { permissionGuidance, providerOf, supportsThreadPermission } from "@canopy/domain/harnesses";
import { permissionModeOf } from "./ui-mappers.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "./module-access.ts";
import { type JsonValue } from "@bufbuild/protobuf";
import { ui, type Command } from "@canopy/contracts";
import { agentKey, fuzzyRank, SUBAGENT_REPORTING_RULES, type AgentBusArgs, type SpawnTarget } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "./thread-sandbox.ts";
import { Invalid, type ThreadRow, type TurnRow } from "./store.ts";
import { previewEntries, readMessagePage, transcriptMessages, transcriptSequence } from "./bus-transcript.ts";
import { finishedTurn } from "./notification-observation.ts";
import { pendingMessages, type BusMessage } from "./bus-messages.ts";
import { isJsonObject } from "@canopy/domain/json";

import { busPermissionMode, type CallSource, type Fx, type ThreadSummary, type TurnInput } from "./agent-bus-types.ts";
import { insertCall, queueTurn, summary, thread } from "./agent-bus-queries.ts";
import { stopThreadResources } from "./thread-cleanup.ts";
import { commandEnqueue } from "./outbox.ts";
import { subagentPermission } from "./automated-permissions.ts";
import { recordCreatedThread } from "./owner-activity.ts";
import {
  canDelegateWithAgentRole,
  preservedThreadAgentRole,
  type ThreadAgentRoleSnapshot,
} from "./thread-agent-role.ts";

export interface BusThreadStore {
  spawnPermission(
    source: CallSource,
    caller: ThreadRow,
    requested?: AgentBusArgs["spawn_thread"]["permission_mode"],
    workerId?: string | null,
  ): Fx<{ permissionMode: string; permissionModeNote: string }>;
  spawn(input: {
    source: CallSource;
    caller: ThreadRow;
    args: AgentBusArgs["spawn_thread"];
    /** Provider instance, model and effort of the new thread (resolveSpawnTarget). */
    target: SpawnTarget;
    hops: number;
    placement?: ui.CreateThreadRequest;
    role?: ThreadAgentRoleSnapshot;
  }): Fx<{ thread: ThreadRow; turn: TurnRow; result: JsonValue }>;
  /**
   * Running ancestors and descendants default to steer; an active wait receives text-only messages through its result.
   * Explicit queue and other targets queue a turn. A result read can consume unentered text, but files always require worker delivery.
   */
  send(input: {
    source: CallSource;
    caller: ThreadRow;
    args: AgentBusArgs["send_message"];
    transfer?: MessageFileTransfer;
    hops: number;
  }): Fx<
    { turn: TurnRow; result: JsonValue; steerId?: undefined } | { turn?: undefined; steerId: string; result: JsonValue }
  >;
  summary(threadId: string): Fx<ThreadSummary>;
  messages(recipient: string, senders: readonly string[], scope?: "tree" | "wait"): Fx<readonly BusMessage[]>;
  /**
   * Threads of the caller's tree: its children, or the whole tree (without the caller); or (all) any thread of the
   * caller's owner, by title (fuzzy) when `query` is given, the most recent activity first.
   */
  listThreads(
    caller: ThreadRow,
    scope: "children" | "tree" | "all",
    options?: { query?: string; limit?: number },
  ): Fx<ThreadSummary[]>;
  readMessagePage(threadId: string, cursor: string): Fx<{ text: string; next_cursor: string | null }>;
  readThread(input: {
    recipient?: string;
    threadId: string;
    afterSeq: number | string;
    limit: number;
    view: "messages" | "items";
  }): Fx<{
    result: { entries: JsonValue[]; nextSeq: number | string; messages: JsonValue[]; messages_pending?: number };
    observedTurnIds: string[];
  }>;
  /** The thread could not be created: its queued turns fail (so callers waiting on them hear back). */
  failQueuedTurns(threadId: string, reason: string): Fx<ReadonlyArray<string>>;
  /** Archives a thread, cancels its queued turns, its schedules and pending notifications about it. */
  close(threadId: string, callerId?: string): Fx<{ workerId: string; command: Command }[]>;
}

const spawn = (
  sql: SqlClient.SqlClient,
  { source, caller, args, target, hops, placement, role }: Parameters<BusThreadStore["spawn"]>[0],
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* lockedOwnerModule(sql, caller.owner_user_id, "threads")))
        return yield* Effect.fail(new Invalid(moduleDisabledMessage("threads")));

      const parent = (yield* sql<Pick<ThreadRow, "settings" | "cwd" | "worktree_id">>`
        SELECT settings,cwd,worktree_id FROM threads WHERE id=${caller.id} AND owner_user_id=${caller.owner_user_id} ${rowLock(sql)}`.pipe(
        Effect.map(jsonRows(sql, "settings")),
      ))[0];

      if (!parent) return yield* Effect.fail(new Invalid("Parent thread not found."));

      if (isSqlite(sql) && (yield* sql`SELECT 1 FROM worker_update_interrupts WHERE turn_id=${source.turnId}`).length)
        return yield* Effect.fail(new Invalid("A worker update interrupted this turn."));

      if (threadSandbox(parent)) return yield* Effect.fail(new Invalid(SANDBOX_DERIVATION_UNAVAILABLE));

      if (!canDelegateWithAgentRole(parent.settings))
        return yield* Effect.fail(new Invalid("This role's tool restrictions disable delegation."));

      const notify = args.notify ?? true;
      yield* insertCall(sql, { source, tool: "spawn_thread", args, status: "completed", hops, notify });
      const id = Bun.randomUUIDv7();
      const inherit = !placement?.workspaceMode || placement.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT;
      const worktreeId = inherit ? parent.worktree_id : placement?.worktreeId || null;

      const cwd = inherit
        ? parent.cwd
        : placement?.cwd ||
          (yield* sql<{
            root_path: string;
          }>`SELECT root_path FROM project_workspaces WHERE id = ${caller.workspace_id}`)[0]!.root_path;

      // Resolve access inside this transaction, after locking and re-reading the parent.
      const access = yield* subagentPermission(sql, source, caller, args.permission_mode);

      if (!supportsThreadPermission(providerOf(target.harness), permissionModeOf(access.permissionMode)))
        return yield* Effect.fail(new Invalid(permissionGuidance(providerOf(target.harness))));

      if (target.harness === "acp")
        yield* requireAcpInstance(sql, caller.owner_user_id, caller.worker_id, target.instance);

      const {
        agentRole: _agentRole,
        agentRoleInstructions: _agentRoleInstructions,
        agentToolPolicy: _agentToolPolicy,
        ...callerSettings
      } = caller.settings;

      const settings: ThreadRow["settings"] = {
        ...callerSettings,
        ...(role ?? (args.fork && preservedThreadAgentRole(parent))),
        ...access,
        model: target.model,
        effort: target.effort,
        serviceTier: target.serviceTier ?? "",
        ...(args.instructions !== undefined && {
          instructions: [caller.settings.instructions, args.instructions].filter(Boolean).join("\n\n"),
        }),
      };

      yield* sql`
            INSERT INTO threads (id, project_id, owner_user_id, kind, parent_thread_id, root_thread_id, depth, origin, spawned_by_call_id,
                                 interaction_route, runtime, provider, provider_profile_id, worker_id, workspace_id, cwd,
                                 fork_source_thread_id, settings, status, title, worktree_id, memory_audience)
            VALUES (${id}, ${caller.project_id}, ${caller.owner_user_id}, 'side', ${caller.id},
                    ${caller.root_thread_id}, ${caller.depth + 1}, 'agent', ${source.callId},
                    ${args.interactions ?? "parent"}, 'worker', ${target.harness},
                    ${target.instance && target.instance !== "native" ? target.instance : null},
                    ${caller.worker_id}, ${caller.workspace_id}, ${cwd},
                    ${args.fork ? caller.id : null}, ${JSON.stringify(settings)}, 'creating', ${args.title.trim()},
                    ${worktreeId}, ${caller.memory_audience ?? ""})`;

      if (caller.worker_id && cwd) yield* checkCheckoutAvailable(sql, caller.worker_id, cwd);
      yield* recordCreatedThread(sql, id, true);

      const input: TurnInput = {
        note: `[canopy] Task from the thread "${caller.title}" (thread_id: ${caller.id}). ` + SUBAGENT_REPORTING_RULES,
        message: args.prompt,
      };

      const turn = yield* queueTurn(sql, {
        threadId: id,
        input,
        trigger: "agent_bus",
        callId: source.callId,
        hops,
      });

      // Stored as returned: a re-sent call gets exactly this.
      const result = {
        thread_id: id,
        turn_id: turn.id,
        provider: agentKey(target),
        ...(settings.agentRole && { role: settings.agentRole }),
        model: settings.model ?? "",
        effort: settings.effort ?? "",
        service_tier: settings.serviceTier ?? "",
        permission_mode: busPermissionMode(settings.permissionMode),
        note: notify
          ? "The side thread is working. You will get a message in this thread when it finishes its turn; continue meanwhile or call wait_threads."
          : "The side thread is working. Use wait_threads when you need its result.",
      };

      yield* sql`
            UPDATE agent_bus_calls SET target_thread_id = ${id}, target_turn_id = ${turn.id}, result = ${JSON.stringify(result)}
             WHERE id = ${source.callId}`;

      return { thread: yield* thread(sql, id), turn, result };
    }),
  );

export function busThreadStore(sql: SqlClient.SqlClient): BusThreadStore {
  const store: BusThreadStore = {
    spawnPermission: (source, caller, requested, workerId) =>
      sql.withTransaction(subagentPermission(sql, source, caller, requested, workerId)),
    spawn: (input) => spawn(sql, input),

    send: (input) => sendBusMessage(sql, input),

    summary: (threadId) => summary(sql, threadId),
    messages: (recipient, senders, scope) => pendingMessages(sql, recipient, senders, scope),

    listThreads: (caller, scope, options) =>
      Effect.gen(function* () {
        if (scope === "all") {
          const owned = yield* sql<{ id: string; title: string }>`
                SELECT t.id, t.title FROM threads t
                 WHERE (${caller.memory_audience ?? ""}='' OR t.memory_audience=${caller.memory_audience ?? ""})
                   AND t.owner_user_id = ${caller.owner_user_id} AND t.id <> ${caller.id} AND t.archived_at IS NULL AND t.deleted_at IS NULL
                 ORDER BY ${isSqlite(sql) ? sql`max` : sql`greatest`}(t.created_at, coalesce((SELECT max(coalesce(u.completed_at, u.started_at, u.queued_at)) FROM turns u WHERE u.thread_id = t.id),t.created_at)) DESC
                 LIMIT 500`;

          const limit = options?.limit ?? 20;
          const query = options?.query?.trim() ?? "";

          const picked = query
            ? fuzzyRank(query, owned, (t) => [t.title || "Untitled"], limit).map((r) => r.item)
            : owned.slice(0, limit);

          return yield* Effect.forEach(picked, (r) => summary(sql, r.id));
        }

        const rows =
          scope === "children"
            ? yield* sql<{
                id: string;
              }>`SELECT id FROM threads WHERE parent_thread_id = ${caller.id} AND (${caller.memory_audience ?? ""}='' OR memory_audience=${caller.memory_audience ?? ""}) AND archived_at IS NULL AND deleted_at IS NULL ORDER BY created_at`
            : yield* sql<{ id: string }>`
                    SELECT id FROM threads WHERE root_thread_id = ${caller.root_thread_id} AND (${caller.memory_audience ?? ""}='' OR memory_audience=${caller.memory_audience ?? ""}) AND id <> ${caller.id} AND archived_at IS NULL AND deleted_at IS NULL
                     ORDER BY depth, created_at`;

        return yield* Effect.forEach(rows, (r) => summary(sql, r.id));
      }),

    readMessagePage: (threadId, cursor) => readMessagePage(sql, threadId, cursor),
    readThread: ({ recipient, threadId, afterSeq, limit, view }) =>
      Effect.gen(function* () {
        // A streamed item may finish after a later item. Page in the same sequence domain as afterSeq.
        const candidates = yield* sql<{
          type: string;
          content: Record<string, JsonValue>;
          first_seq: string;
          last_seq: string;
          turn_id: string | null;
          turn_status: string | null;
          final: boolean;
          item_id: string;
        }>`
              SELECT i.item_id, i.type, i.content, CAST(i.first_seq AS TEXT) AS first_seq,
                     CAST(i.last_seq AS TEXT) AS last_seq, i.turn_id, u.status AS turn_status,
                     i.type = 'agent_message' AND NOT EXISTS (
                       SELECT 1 FROM thread_items later WHERE later.thread_id = i.thread_id AND later.turn_id = i.turn_id
                         AND later.type = 'agent_message' AND later.first_seq > i.first_seq) AS final
                FROM thread_items i LEFT JOIN turns u ON u.id = i.turn_id
               WHERE i.thread_id = ${threadId} AND i.last_seq > ${afterSeq}
                 AND u.rewind_id IS NULL
                 AND (${view} = 'items' OR i.type IN ('user_message', 'agent_message'))
               ORDER BY i.last_seq LIMIT ${limit}`.pipe(Effect.map(jsonRows(sql, "content")));

        const entries = previewEntries(threadId, candidates);
        const rows = candidates.slice(0, entries.length);
        const messages = recipient ? yield* pendingMessages(sql, recipient, [threadId]) : [];

        const covered = yield* sql<{ id: string; source_item_id: string | null }>`SELECT id, source_item_id
          FROM agent_bus_calls WHERE id IN (${uuidSet(
            sql,
            messages.map((message) => message.call_id),
          )})`;

        const observed = messages.filter((message) =>
          rows.some(
            (row) =>
              (row.type === "tool_call" &&
                row.item_id === covered.find((call) => call.id === message.call_id)?.source_item_id) ||
              (row.type === "agent_message" &&
                row.turn_id === message.turn_id &&
                isJsonObject(row.content["agentMessage"]) &&
                row.content["agentMessage"]["text"] === message.text),
          ),
        );

        return {
          result: {
            entries,
            nextSeq: rows.length > 0 ? transcriptSequence(rows[rows.length - 1]!.last_seq) : afterSeq,
            ...transcriptMessages(observed),
          },
          observedTurnIds: rows.flatMap((r) =>
            r.final && r.turn_id && finishedTurn(r.turn_status ?? "") ? [r.turn_id] : [],
          ),
        };
      }),

    failQueuedTurns: (threadId, reason) =>
      sql<{ id: string }>`
            UPDATE turns SET status = 'failed', error = ${reason}, error_source = 'platform', completed_at = ${databaseNow(sql)}
             WHERE thread_id = ${threadId} AND status = 'queued' RETURNING id`.pipe(
        Effect.map((rows) => rows.map((r) => r.id)),
      ),

    close: (threadId, callerId) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT id FROM threads WHERE id = ${threadId} ${rowLock(sql)}`;
          const commands = yield* stopThreadResources(sql, commandEnqueue(sql), [threadId]);
          yield* sql`UPDATE threads SET status = 'archived', archived_at = coalesce(archived_at, ${databaseNow(sql)}),
            archived_by = 'agent', archived_by_thread_id = ${callerId ?? null}
            WHERE id = ${threadId} AND archived_at IS NULL AND deleted_at IS NULL`;

          return commands;
        }),
      ),
  };

  return store;
}
