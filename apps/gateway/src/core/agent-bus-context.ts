import type { StoreDatabase } from "../store/transaction.ts";
import { isEntityId } from "@canopy/domain/computers";
import { isHarness } from "@canopy/domain/harnesses";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { AgentToolResultSchema, ui, type AgentToolCall, type AgentToolResult } from "@canopy/contracts";
import { type AgentBusArgs, type AgentBusCall, type SpawnInstance, type SpawnTarget } from "@canopy/domain";
import { Predicate, Schema, type Effect } from "effect";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { MessageFileTransfer } from "../store/image-publications.ts";
import type { ThreadMediaRequest } from "../store/image-gallery.ts";
import type { ThreadAgentRoleSnapshot } from "../store/thread-agent-role.ts";
import {
  AgentBusStore,
  GatewayStore,
  truncate,
  type CallSource,
  type ThreadRow,
  type TurnRow,
} from "../store/index.ts";

/**
 * Agent bus runtime (docs/agent-bus.md): agents delegate work to side threads (on any provider instance of their
 * worker) and talk to the other threads of their tree, or to any thread of their owner like the user would, through
 * tool calls the worker forwards (AgentToolCall).
 *
 * Every call: strict decode -> facts from the database -> authorizeBusCall (packages/domain) -> execute.
 * Calls are idempotent by call_id: a call re-sent after a reconnect gets its stored result.
 * spawn_thread and send_message return at once; the caller hears back through a platform steer (or a turn)
 * when the target's turn finishes, or polls with wait_threads / get_thread.
 */

export interface BusHost {
  ownerUserId: string;
  linked?(request: AgentToolCall, call: AgentBusCall, caller: ThreadRow): Promise<JsonValue | undefined>;
  extend?(call: AgentBusCall, caller: ThreadRow, result: JsonValue): Promise<JsonValue>;
  run<A, E>(effect: Effect.Effect<A, E, GatewayStore | AgentBusStore | StoreDatabase>): Promise<A>;
  permissionMutation?<A>(threadId: string, perform: () => Promise<A>): Promise<A>;
  /** Sends CreateThread for a new thread (with its fork point) and announces it. */
  startThread(row: ThreadRow): Promise<void>;
  startAgentThread(
    source: CallSource,
    caller: ThreadRow,
    args: AgentBusArgs["start_thread"],
    hops: number,
    target: SpawnTarget,
  ): Promise<JsonValue>;
  agentThreadCatalog(caller: ThreadRow, args: AgentBusArgs["list_agents"]): Promise<Record<string, JsonValue>>;
  resolveSubagentRole?(
    caller: ThreadRow,
    args: AgentBusArgs["spawn_thread"],
    base: SpawnTarget,
  ): Promise<{ role: ThreadAgentRoleSnapshot; target: SpawnTarget } | undefined>;
  prepareWorkspace?(caller: ThreadRow, args: AgentBusArgs["spawn_thread"]): Promise<ui.CreateThreadRequest>;
  switchWorktree(
    source: CallSource,
    caller: ThreadRow,
    args: AgentBusArgs["switch_worktree"],
    hops: number,
  ): Promise<JsonValue>;
  nameWorkspace?(thread: ThreadRow, prompt: string): Promise<void>;
  /** A turn was queued in a thread: announce it and start it when the thread is free. */
  queued(threadId: string, turn: TurnRow): Promise<void>;
  /** A message was stored as a steer of a running turn: send it to the worker. */
  steered(steerId: string): Promise<void>;
  fallbackSteer(steerId: string): Promise<void>;
  interaction(interaction: ui.Interaction): Promise<void>;
  interrupt(threadId: string): Promise<void>;
  redeliver(workerId: string): Promise<void>;
  answer(by: { threadId: string }, request: ui.AnswerInteractionRequest): Promise<ui.Interaction>;
  broadcastThread(threadId: string): Promise<void>;
  /** Publish committed consumption of queued inputs and unentered steers to every live client. */
  inputsChanged(threadId: string): Promise<void>;
  /** An agent created or cancelled a schedule: announce it. */
  scheduleChanged(scheduleId: string): Promise<void>;
  messageDelegatingBot(
    source: CallSource,
    caller: ThreadRow,
    args: AgentBusArgs["message_delegating_bot"],
  ): Promise<JsonValue>;
  requestSecret(
    source: CallSource,
    args: AgentBusArgs["request_secret"],
    connection?: WorkerConnection,
  ): Promise<JsonValue>;
  transferMessageFiles(
    source: CallSource,
    caller: ThreadRow,
    paths: readonly string[],
    hash: string,
    commit: (transfer: MessageFileTransfer) => Promise<JsonValue>,
  ): Promise<JsonValue>;
  publishMedia(source: CallSource, caller: ThreadRow, request: ThreadMediaRequest): Promise<JsonValue>;
  proposePlugin(
    source: CallSource,
    caller: ThreadRow,
    args: AgentBusArgs["propose_plugin"],
    connection?: WorkerConnection,
  ): Promise<JsonValue>;
  importImageReply(source: CallSource, caller: ThreadRow, itemId: string): Promise<JsonValue>;
  renderVisual(
    source: CallSource,
    caller: ThreadRow,
    args: AgentBusArgs["render_visual"] | AgentBusArgs["render_html"],
  ): Promise<JsonValue>;
  /**
   * The provider instances of the thread's worker a subagent can run on (enabled there, with their availability and
   * the pickers' model catalogs); undefined before the worker reported its configuration.
   */
  spawnInstances(thread: ThreadRow): Promise<readonly SpawnInstance[] | undefined>;
  /** The thread's background tasks (list, get, stop): core/background-tasks.ts. */
  backgroundTask(
    call: Extract<AgentBusCall, { tool: "list_background_tasks" | "get_background_task" | "stop_background_task" }>,
    callerId: string,
  ): Promise<JsonValue>;
  /** CI check watches of the calling thread's linked pull requests: github/pr-check-watches.ts. */
  prChecks(
    call: Extract<
      AgentBusCall,
      { tool: "link_pull_request" | "watch_pr_checks" | "list_pr_watches" | "cancel_pr_watch" }
    >,
    source: CallSource,
    caller: ThreadRow,
    hops: number,
  ): Promise<JsonValue>;
  /** Process watchdogs of the calling thread: core/process-watchdogs.ts. */
  watchdog(
    call: Extract<AgentBusCall, { tool: "create_watchdog" | "list_watchdogs" | "cancel_watchdog" }>,
    source: CallSource,
    caller: ThreadRow,
    hops: number,
  ): Promise<JsonValue>;
}

export const WAIT_POLL_MS = 1_000;

/** Tools that persist their own call (reads store their result together with notification consumption). */
export const STORES_ITS_CALL = new Set([
  "propose_plugin",
  "show_images",
  "show_video",
  "render_visual",
  "render_html",
  "spawn_thread",
  "start_thread",
  "switch_worktree",
  "send_message",
  "message_delegating_bot",
  "schedule_wakeup",
  "schedule_recurring",
  "ask_user",
  "read_thread",
  "get_thread",
  "wait_threads",
]);

/** What the calling thread runs on: a subagent's default. */
export function callerTarget(thread: ThreadRow, turn?: TurnRow): SpawnTarget {
  return {
    harness: isHarness(thread.provider) ? thread.provider : "codex",
    instance: thread.provider_profile_id || "native",
    model: thread.settings.model ?? "",
    effort: thread.settings.effort ?? "",
    serviceTier: turn?.thread_permission_mode ? (turn.service_tier ?? "") : (thread.settings.serviceTier ?? ""),
  };
}

export { BusRefusal } from "../errors.ts";

export function scheduleIdOf(result: JsonValue): string | undefined {
  return Predicate.isObject(result) && Predicate.isString(result["schedule_id"]) ? result["schedule_id"] : undefined;
}

const addressFields = new Set(["thread_id", "schedule_id", "question_set_id", "request_id", "turn_id", "watch_id"]);

/** UUID columns return canonical lowercase on both databases. Normalize addresses before routing and authorization. */
export function canonicalBusCall<T extends AgentBusCall>(call: T): T {
  const addresses = Object.fromEntries(
    Object.entries(call.args).flatMap(([key, value]) =>
      addressFields.has(key) && Predicate.isString(value) && isEntityId(value) ? [[key, value.toLowerCase()]] : [],
    ),
  );

  return {
    ...call,
    args: {
      ...call.args,
      ...addresses,
      ...("thread_ids" in call.args && { thread_ids: call.args.thread_ids.map((id) => id.toLowerCase()) }),
    },
  };
}

export function targetsOf(call: AgentBusCall): string[] {
  switch (call.tool) {
    case "send_message":
    case "get_thread":
    case "interrupt_thread":
    case "close_thread":
      return [call.args.thread_id];
    case "wait_threads":
      return [...call.args.thread_ids];
    case "read_thread":
    case "schedule_wakeup":
    case "schedule_recurring":
    case "list_background_tasks":
    case "get_background_task":
    case "stop_background_task":
      return call.args.thread_id ? [call.args.thread_id] : [];
    default:
      return [];
  }
}

export function ok(callId: string, result: JsonValue): AgentToolResult {
  const json = JSON.stringify(result);

  return create(AgentToolResultSchema, { callId, isError: false, content: json, resultJson: json });
}

export function failure(callId: string, reason: string): AgentToolResult {
  return create(AgentToolResultSchema, {
    callId,
    isError: true,
    content: reason,
    resultJson: JSON.stringify({ error: reason }),
  });
}

export function safeJson(text: string): JsonValue {
  try {
    return Schema.decodeUnknownSync(Schema.MutableJson)(JSON.parse(text));
  } catch {
    // Opaque tool output is retained as bounded text.
    return { raw: truncate(text, 2_000) };
  }
}

export const busState: unique symbol = Symbol("AgentBus state");

export class AgentBusState {
  host!: BusHost;
  notificationCursor: string | undefined;
  fallbackCursor: string | undefined;
}

/** Linked delegation receives the active tier even when this turn overrides the stored default. */
export function callerWithServiceTier(thread: ThreadRow, turn?: TurnRow): ThreadRow {
  return { ...thread, settings: { ...thread.settings, serviceTier: callerTarget(thread, turn).serviceTier ?? "" } };
}
