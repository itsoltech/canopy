import { Result, Schema } from "effect";
import { browserHandoffProblem, QUESTION_TOOLS, questionsProblem } from "./questions.ts";
import { BACKGROUND_TASK_TOOLS } from "./background-tasks.ts";
import { PR_CHECK_TOOLS } from "./pr-checks.ts";
import { WATCHDOG_TOOLS, createWatchdogProblem } from "./watchdogs.ts";
import { TASK_TOOLS } from "./tasks.ts";
import { isEntityId } from "../computers.ts";
import { MAX_ATTACHMENT_COUNT } from "../attachments/files.ts";
import { IMAGE_REPLY_LIMITS, IMAGE_TOOLS } from "./images.ts";
import { showModel } from "./model.ts";
import { showTimeline } from "./timeline.ts";
import { SECRET_TOOLS, requestSecretProblem } from "./secrets.ts";
import { DELEGATING_BOT_MESSAGE_GUIDANCE, SUBAGENT_REPORTING_RULES } from "./communication.ts";
import { RENDER_VISUAL_MAX_ARGUMENTS, renderVisualProblem, renderHtmlProblem, VISUAL_TOOLS } from "./visuals.ts";
import { HTML_DOCUMENT_BYTES, htmlBytes } from "../visuals/html-source.ts";
import { SETTINGS_GUIDE_TOOL, settingsGuide } from "./settings-guide.ts";
import { readProviderHistory } from "./provider-history.ts";
import { switchWorktree } from "./worktree.ts";
import { ListAgents, Notify, Prompt, SpawnThread, StartThread } from "./thread-creation.ts";
import {
  PLUGIN_PROPOSAL_DESCRIPTION,
  PLUGIN_PROPOSAL_MAX_ARGUMENTS,
  PLUGIN_PROPOSAL_TOOL,
  ProposePlugin,
} from "../plugin-proposal.ts";

export { RequestSecret } from "./secrets.ts";

export { ListAgents, SpawnThread, StartThread } from "./thread-creation.ts";

export { SPAWN_PERMISSION_MODES, type SpawnPermissionMode } from "../permission-modes.ts";

/**
 * Agent bus tools: how agents delegate work and start independent threads (docs/agent-bus.md).
 * Defined once here; the worker exposes them to Claude (in-process MCP server) and Codex
 * (dynamicTools) from the generated JSON Schema, and the gateway decodes calls with the same schemas.
 *
 * Design rules:
 * - spawn/start/send return immediately (ids); completion arrives as a platform steer (or a turn) or via wait,
 * - wait is bounded and safe to repeat (provider tool timeouts, worker restarts),
 * - results carry ids, never other threads' full transcripts unless asked (read_thread),
 * - two levels only: a main thread (level 0) orchestrates side threads (level 1); side threads
 *   do not get tools to start or control other threads (agentBusToolsFor),
 * - scheduling is a platform feature (durable, visible), replacing provider-native timers,
 * - these are the only subagent tools: the harnesses' own (Codex spawn_agent, Claude Agent/Task) are off
 *   (apps/worker/src/providers/native-tools.ts), so descriptions say when to use them for delegation.
 */

const ThreadId = Schema.String.check(Schema.makeFilter(isEntityId)).annotate({
  description: "Thread id returned by spawn_thread or list_threads, including its computer suffix.",
});

const AnyThreadId = Schema.String.check(Schema.makeFilter(isEntityId)).annotate({
  description:
    "Thread id from spawn_thread, start_thread, list_threads (scope all finds the user's threads by title), or a thread the user mentioned.",
});

export const SendMessage = Schema.Struct({
  thread_id: AnyThreadId,
  target_kind: Schema.optionalKey(
    Schema.Literals(["thread", "bot"]).annotate({
      description: "thread (default), or bot using a bot id from list_agents.",
    }),
  ),
  prompt: Prompt.annotate({ description: "Follow-up message for the target thread." }),
  files: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(4096)))
      .check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ATTACHMENT_COUNT))
      .annotate({
        description:
          "Regular files inside your workspace, in order. Works across workers on the same gateway. Use files for patches and large results instead of pasting Base64. The owner's attachment limits apply to file size, message size and file count.",
      }),
  ),
  delivery: Schema.optionalKey(
    Schema.Literals(["queue", "steer"]).annotate({
      description:
        "Defaults to steer for a running parent/ancestor or subagent, otherwise queue. Use steer for clarifications to ongoing work; queue explicitly requests a separate next turn. A steer that cannot join falls back to queue. A waiting recipient receives text-only messages through wait_threads.",
    }),
  ),
  notify: Schema.optionalKey(Notify),
});

export const WaitThreads = Schema.Struct({
  thread_ids: Schema.Array(
    ThreadId.annotate({
      description:
        "Another thread in your tree or one you started directly on this gateway. Preserve any computer suffix.",
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  until: Schema.optionalKey(
    Schema.Literals(["any", "all"]).annotate({ description: "Return when any (default) or all threads are idle." }),
  ),
  timeout_seconds: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 300 })).annotate({
      description: "Max wait in seconds (default 120). Use 300 for long tasks. On timeout, call again to keep waiting.",
    }),
  ),
});

export const GetThread = Schema.Struct({ thread_id: AnyThreadId });

export const ReadThread = Schema.Struct({
  thread_id: Schema.optionalKey(
    AnyThreadId.annotate({
      description: "Omit for your own messages. For another thread, include its computer suffix if present.",
    }),
  ),
  message_cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)).annotate({
      description:
        "Use a truncated entry's message_cursor to read from the start, then pass each next_cursor here. Keep the same thread_id and omit view, limit and after_seq.",
    }),
  ),
  after_seq: Schema.optionalKey(
    Schema.Union([
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
      Schema.String.check(
        Schema.makeFilter((value) => /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n),
      ),
    ]).annotate({ description: "Pass nextSeq unchanged. Large sequence numbers are decimal strings." }),
  ),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  view: Schema.optionalKey(
    Schema.Literals(["messages", "items"]).annotate({
      description: "messages (default): user and agent messages only. items: every tool call and result.",
    }),
  ),
});

export const ListThreads = Schema.Struct({
  scope: Schema.optionalKey(
    Schema.Literals(["children", "tree", "all"]).annotate({
      description:
        "children (default): threads you spawned. tree: the whole thread tree. all: every thread of the user (any project and worker), " +
        "most recent first, with its project and worker; use query to find one by title.",
    }),
  ),
  query: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description: "scope all: words of the thread's title (fuzzy match), best match first.",
    }),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "scope all: at most this many (default 20).",
    }),
  ),
});

export const InterruptThread = Schema.Struct({ thread_id: ThreadId });
export const CloseThread = Schema.Struct({ thread_id: ThreadId });

export const ListInteractions = Schema.Struct({});

export const AnswerInteraction = Schema.Struct({
  request_id: ThreadId.annotate({
    description: "Interaction id from list_interactions or a notification, including its computer suffix.",
  }),
  response: Schema.Literals(["allow", "deny", "answer", "cancel"]).annotate({
    description: "allow/deny for permission prompts, answer for questions and forms, cancel to dismiss.",
  }),
  answer_json: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(100_000)).annotate({
      description: "Required for answer: the answer as JSON.",
    }),
  ),
  message: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(10_000)).annotate({
      description: "Reason passed to the agent (useful with deny).",
    }),
  ),
});

const ScheduleTarget = Schema.optionalKey(
  Schema.String.check(Schema.isUUID()).annotate({
    description: "Thread to run in: yours (default) or one you spawned.",
  }),
);

export const ScheduleWakeup = Schema.Struct({
  prompt: Prompt.annotate({ description: "Message delivered when the time comes (e.g. what to check)." }),
  delay_seconds: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 60, maximum: 7 * 24 * 3600 })).annotate({
      description: "Run after this many seconds.",
    }),
  ),
  at: Schema.optionalKey(
    Schema.String.annotate({ description: "Run at this time (ISO 8601 with offset). Use either at or delay_seconds." }),
  ),
  thread_id: ScheduleTarget,
});

export const ScheduleRecurring = Schema.Struct({
  prompt: Prompt,
  cron: Schema.String.check(Schema.isMinLength(9), Schema.isMaxLength(120)).annotate({
    description: "Five-field cron expression, e.g. '*/30 * * * *'. Minimum interval 5 minutes.",
  }),
  timezone: Schema.optionalKey(Schema.String.annotate({ description: "IANA time zone (default UTC)." })),
  until: Schema.optionalKey(Schema.String.annotate({ description: "Stop after this time (ISO 8601)." })),
  max_runs: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))),
  thread_id: ScheduleTarget,
});

export const ListSchedules = Schema.Struct({});

export const CancelSchedule = Schema.Struct({ schedule_id: Schema.String.check(Schema.isUUID()) });

interface ToolDefinition<S extends Schema.Top> {
  readonly name: string;
  readonly description: string;
  readonly args: S;
  /** Changes state (spawns, sends, stops) as opposed to only reading it. */
  readonly mutates: boolean;
}

const define = <S extends Schema.Top>(tool: ToolDefinition<S>) => tool;

export const AGENT_BUS_TOOLS = {
  ...QUESTION_TOOLS,
  ...IMAGE_TOOLS,
  [showModel.name]: showModel,
  [showTimeline.name]: showTimeline,
  ...VISUAL_TOOLS,
  [PLUGIN_PROPOSAL_TOOL]: define({
    name: PLUGIN_PROPOSAL_TOOL,
    description: PLUGIN_PROPOSAL_DESCRIPTION,
    args: ProposePlugin,
    mutates: true,
  }),
  [SETTINGS_GUIDE_TOOL]: settingsGuide,
  switch_worktree: switchWorktree,
  read_provider_history: readProviderHistory,
  ...SECRET_TOOLS,
  // The thread's task list, pinned above the composer: tasks.ts.
  ...TASK_TOOLS,
  list_agents: define({
    name: "list_agents",
    description:
      "Find projects, workers and configured workspaces for start_thread and switch_worktree. Lists provider instances, models, reasoning efforts and speeds for the current or selected worker. " +
      "Use spawn_thread for side delegation and start_thread for independent tasks. Call without filters for worker_pools available to this turn, including their source, allowed branches, rates and spending limits. Also lists linked computers by machine name, their projects, workspaces, workers and bots. " +
      "Remote operations fail immediately if their computer is unreachable or needs an update.",
    args: ListAgents,
    mutates: false,
  }),
  spawn_thread: define({
    name: "spawn_thread",
    description:
      "Start a subagent: delegate a task to a new side thread, inheriting your working directory/worktree unless workspace_mode chooses another placement. By default a copy of you; it can run on " +
      "another provider, model and effort (any provider instance from list_agents), with its own instructions " +
      "and the permissions selected by the owner (same as yours by default). Use this whenever you want to delegate, parallelize or get a second opinion; it is the subagent tool here " +
      "(there is no spawn_agent or Task tool). The user sees the thread and can steer it. Returns at once with thread_id and turn_id; " +
      "its final message is reported to you automatically when it finishes, or call wait_threads to wait for it. To delegate to a temporary worker, use start_thread with pool_id.",
    args: SpawnThread,
    mutates: true,
  }),
  start_thread: define({
    name: "start_thread",
    description:
      "Start an independent main thread and queue its first task in one of the user's configured placements. " +
      "Omit project, worker and workspace to use your current placement. Call list_agents to discover destinations and models. " +
      "Include the context the task needs. Returns thread_id and turn_id, and reports the outcome to you when the first turn finishes by default. " +
      "Continue other work or use wait_threads if blocked on a thread started on this gateway, even on another worker. " +
      "For an isolated step in a plan, pool_id waits for a temporary worker to start. Copy pools use the project checkout’s committed HEAD. SSH pools clone an allowed git_branch from the saved repository. Local edits and untracked files stay here. Ask the agent to return a patch or publish its work to an authorized destination before the worker expires. Use spawn_thread to delegate within your thread tree.",
    args: StartThread,
    mutates: true,
  }),
  message_delegating_bot: define({
    name: "message_delegating_bot",
    description: DELEGATING_BOT_MESSAGE_GUIDANCE,
    args: Schema.Struct({
      text: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(80_000)),
      attachment_paths: Schema.optionalKey(
        Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)))
          .check(Schema.isMaxLength(IMAGE_REPLY_LIMITS.turnCount))
          .annotate({ description: "Selected files inside this thread's workspace, in display order." }),
      ),
    }),
    mutates: true,
  }),
  send_message: define({
    name: "send_message",
    description:
      "Send a message to another thread's agent, as the user would: a subagent you spawned, your parent, a sibling, or any other thread " +
      "of the user (find it with list_threads scope all, or one the user mentioned). queue runs it as the target's next turn, steer joins " +
      "its running turn. A running parent/ancestor or subagent defaults to steer; a waiting recipient receives text in wait_threads. Files arrive with a turn or steer. " +
      "Clarifications belong in the running turn; reserve queue for a separate task. Do not send acknowledgments or requests to finalize work already reported. " +
      "The target sees your thread as sender; with notify you get its reply when that turn ends.\n\n" +
      SUBAGENT_REPORTING_RULES,
    args: SendMessage,
    mutates: true,
  }),
  wait_threads: define({
    name: "wait_threads",
    description:
      "Wait for any (default) or all threads to finish their current work. Use for other threads in your tree and threads you directly started with start_thread on this gateway, even on another worker. " +
      "On linked computers only your subagents support waiting. Returns each thread's status, last turn's outcome and final message. Can return early for questions routed to a parent or local text messages. Returned text-only messages are consumed without another input. " +
      "Pass last_message_cursor to read_thread as message_cursor for the full reply. On timeout, call wait_threads again if still blocked.",
    args: WaitThreads,
    mutates: false,
  }),
  get_thread: define({
    name: "get_thread",
    description:
      "One-time status lookup. Use wait_threads to wait for delegated work. Shows running or queued work, pending questions, provider, model and " +
      "permissions, last turn's outcome and final message. Pass last_message_cursor to read_thread as message_cursor for the full reply. Within your tree, also returns and consumes pending text-only messages from that thread.",
    args: GetThread,
    mutates: false,
  }),
  read_thread: define({
    name: "read_thread",
    description:
      "Read your own user and agent messages, or another thread's transcript. Use wait_threads to wait for delegated work. To page through history, pass nextSeq as after_seq. Stop at an empty page. Reading another thread consumes only the pending text messages returned in messages. " +
      "For the full text of a truncated user or agent message, follow message_cursor and concatenate text pages without separators until next_cursor is null. These reads consume nothing.",
    args: ReadThread,
    mutates: false,
  }),
  list_threads: define({
    name: "list_threads",
    description:
      "List your subagents (side threads), the whole thread tree, or (scope all) any of the user's threads to message, with status and last result.",
    args: ListThreads,
    mutates: false,
  }),
  interrupt_thread: define({
    name: "interrupt_thread",
    description: "Interrupt the running turn of a thread you spawned (directly or indirectly).",
    args: InterruptThread,
    mutates: true,
  }),
  close_thread: define({
    name: "close_thread",
    description: "Finish a thread you spawned: stops its work and archives it. Its transcript stays readable.",
    args: CloseThread,
    mutates: true,
  }),
  list_interactions: define({
    name: "list_interactions",
    description: "Permission prompts and questions from your side threads that are waiting for your answer.",
    args: ListInteractions,
    mutates: false,
  }),
  answer_interaction: define({
    name: "answer_interaction",
    description:
      "Answer a permission prompt or question from one of your side threads. The user can always answer instead.",
    args: AnswerInteraction,
    mutates: true,
  }),
  schedule_wakeup: define({
    name: "schedule_wakeup",
    description: "Run a prompt once, later (e.g. check CI in 10 minutes). Durable: survives restarts.",
    args: ScheduleWakeup,
    mutates: true,
  }),
  schedule_recurring: define({
    name: "schedule_recurring",
    description: "Run a prompt on a cron schedule. Set until or max_runs.",
    args: ScheduleRecurring,
    mutates: true,
  }),
  list_schedules: define({
    name: "list_schedules",
    description: "Schedules of your thread and the threads you spawned.",
    args: ListSchedules,
    mutates: false,
  }),
  cancel_schedule: define({
    name: "cancel_schedule",
    description: "Cancel a schedule of your thread or of a thread you spawned.",
    args: CancelSchedule,
    mutates: true,
  }),
  // The thread's own background work (list, inspect, stop): background-tasks.ts.
  ...BACKGROUND_TASK_TOOLS,
  // CI checks of the thread's linked pull requests (watch, list, cancel): pr-checks.ts.
  ...PR_CHECK_TOOLS,
  ...WATCHDOG_TOOLS,
} as const;

export type AgentBusToolName = keyof typeof AGENT_BUS_TOOLS;

/** Decoded arguments per tool. */
export type AgentBusArgs = {
  readonly [K in AgentBusToolName]: Schema.Schema.Type<(typeof AGENT_BUS_TOOLS)[K]["args"]>;
};

export type AgentBusCall = {
  readonly [K in AgentBusToolName]: { readonly tool: K; readonly args: AgentBusArgs[K] };
}[AgentBusToolName];

export function isAgentBusTool(name: string): name is AgentBusToolName {
  return Object.hasOwn(AGENT_BUS_TOOLS, name);
}

export const AGENT_BUS_TOOL_NAMES: readonly AgentBusToolName[] = Object.keys(AGENT_BUS_TOOLS).filter(isAgentBusTool);

/**
 * Strictly decodes a tool call coming from a model. Unknown tools, unknown properties
 * and invalid values are errors (returned to the model as a tool error, never guessed).
 */
export function decodeAgentBusCall(name: string, argumentsJson: string): Result.Result<AgentBusCall, string> {
  if (!isAgentBusTool(name)) return Result.fail(`unknown agent bus tool "${name}"`);

  if (
    name === PLUGIN_PROPOSAL_TOOL &&
    (argumentsJson.length > PLUGIN_PROPOSAL_MAX_ARGUMENTS || htmlBytes(argumentsJson) > PLUGIN_PROPOSAL_MAX_ARGUMENTS)
  )
    return Result.fail("propose_plugin: arguments exceed the size limit");

  if (
    name === "render_html" &&
    (argumentsJson.length > HTML_DOCUMENT_BYTES + 8192 || htmlBytes(argumentsJson) > HTML_DOCUMENT_BYTES + 8192)
  )
    return Result.fail("render_html: arguments exceed 512 KiB plus 8 KiB metadata");

  if (name === "render_visual" && argumentsJson.length > RENDER_VISUAL_MAX_ARGUMENTS)
    return Result.fail("render_visual: arguments are larger than the 128 KiB spec limit");
  let raw: unknown;

  try {
    raw = argumentsJson.trim() === "" ? {} : JSON.parse(argumentsJson);
  } catch {
    return Result.fail(`${name}: arguments are not valid JSON`);
  }

  // SAFETY: only widens the indexed union of argument schemas, which TypeScript cannot call; the codec stays the one
  // registered for `name`.
  const decoded = Schema.decodeUnknownResult(AGENT_BUS_TOOLS[name].args as Schema.Codec<unknown>)(raw, {
    onExcessProperty: "error",
  });

  if (Result.isFailure(decoded))
    return Result.fail(
      name === PLUGIN_PROPOSAL_TOOL
        ? "propose_plugin: provide a valid plugin manifest and source"
        : `${name}: ${decoded.failure.message}`,
    );
  // SAFETY: `decoded` came from AGENT_BUS_TOOLS[name].args, and AgentBusArgs[name] is that schema's Type.
  const call = { tool: name, args: decoded.success } as AgentBusCall;

  if (call.tool === "send_message" && call.args.files) {
    if (call.args.target_kind === "bot") return Result.fail("Files can only be sent to a thread.");

    if (new Set(call.args.files).size !== call.args.files.length) return Result.fail("Attach each file once.");
  }

  const problem =
    (call.tool === "read_thread" &&
      call.args.message_cursor !== undefined &&
      (call.args.after_seq !== undefined || call.args.limit !== undefined || call.args.view !== undefined) &&
      "Omit view, limit and after_seq when using message_cursor.") ||
    (call.tool === "ask_user" && (browserHandoffProblem(call.args) || questionsProblem(call.args.questions))) ||
    (call.tool === "request_secret" && requestSecretProblem(call.args)) ||
    (call.tool === "render_visual" && renderVisualProblem(call.args)) ||
    (call.tool === "render_html" && renderHtmlProblem(call.args)) ||
    (call.tool === "create_watchdog" && createWatchdogProblem(call.args));

  if (problem) return Result.fail(`${call.tool}: ${problem}`);

  return Result.succeed(call);
}
