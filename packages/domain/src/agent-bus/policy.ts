import { sessionForkProblem } from "../harnesses.ts";
import { Result } from "effect";

import {
  AGENT_BUS_TOOL_NAMES,
  SPAWN_PERMISSION_MODES,
  type AgentBusCall,
  type AgentBusToolName,
  type SpawnPermissionMode,
} from "./tools.ts";
import { SETTINGS_GUIDE_TOOL } from "./settings-guide.ts";

/**
 * Who may do what on the agent bus (docs/agent-bus.md#4-reguły-dostępu-i-limity).
 * Pure: the gateway loads the facts (tree, counts, hops, referenced rows) in the same
 * transaction and asks here.
 *
 * - Two levels: main threads (depth 0) orchestrate; side threads (depth 1) cannot start
 *   or control other threads, and are not offered those tools at all.
 * - Wait for another thread in the tree or an independent thread started directly by the caller on this gateway.
 *   Messages and reads reach any thread of the same owner, like the user writing there (other trees, projects,
 *   workers); threads of other owners look like missing ones.
 * - Control (interrupt, close, answering interactions, schedules of others) only over own descendants.
 * - An agent-created thread never gets broader permissions than the thread that started it.
 * - Every turn started through the bus (messages, notifications, agent-created schedules)
 *   carries hops = hops of the causing turn + 1; human input and provider wake-ups start at 0.
 *   A generous chain limit stops runaway agent loops, including across trees.
 */

export interface ThreadNode {
  readonly id: string;
  readonly rootId: string;
  readonly depth: number;
  /** Parent first, root last. Empty for the root. */
  readonly ancestorIds: readonly string[];
  /** Verified local start_thread source for waits. This is not a parent relationship. */
  readonly startedByThreadId?: string;
  /** The user the thread belongs to. */
  readonly ownerId: string;
  readonly provider: string;
  /** Provider instance (threads.provider_profile_id, "native" for the device login). */
  readonly instance?: string;
  readonly archived: boolean;
  readonly hasDelegatingBot?: boolean;
}

export interface InteractionFacts {
  readonly id: string;
  readonly threadId: string;
  readonly kind: "permission" | "question" | "elicitation";
  readonly routedTo: "parent" | "human";
  readonly status: string;
}

export interface ScheduleFacts {
  readonly id: string;
  readonly threadId: string;
}

export interface BusLimits {
  readonly maxDepth: number;
  readonly maxChildrenPerThread: number;
  readonly maxActiveThreadsPerTree: number;
  readonly maxHops: number;
  readonly maxSchedulesPerThread: number;
  readonly maxRecurringDays: number;
  readonly minCronMinutes: number;
}

export const DEFAULT_BUS_LIMITS: BusLimits = {
  maxDepth: 1, // main thread + one level of side threads; matches threads_max_depth
  maxChildrenPerThread: 8,
  maxActiveThreadsPerTree: 16,
  maxHops: 256,
  maxSchedulesPerThread: 10,
  maxRecurringDays: 30,
  minCronMinutes: 5,
};

export interface BusFacts {
  readonly caller: ThreadNode;
  /** Hops of the caller's current turn (0 for human input and provider wake-ups). */
  readonly callerHops: number;
  /** Threads addressed by the call (thread_id / thread_ids / schedule target), resolved. Missing ids are absent. */
  readonly targets: ReadonlyMap<string, ThreadNode>;
  /** spawn_thread: non-archived children of the caller and busy threads in the tree. */
  readonly callerChildren: number;
  readonly activeInTree: number;
  /** spawn_thread: provider and instance the new thread will run on (resolved from its arguments). */
  readonly spawnProvider?: string;
  readonly spawnInstance?: string;
  /** Effective permission mode of the caller, also the ceiling for a new thread. */
  readonly callerPermissionMode?: SpawnPermissionMode;
  /** The caller is restricted to a private audience. */
  readonly callerRestricted?: boolean;
  /** answer_interaction: the referenced interaction. */
  readonly interaction?: InteractionFacts;
  /** cancel_schedule: the referenced schedule. */
  readonly schedule?: ScheduleFacts;
  /** schedule_*: active schedules of the target thread. */
  readonly targetSchedules?: number;
  readonly now: Date;
}

export type BusDecision =
  | { readonly allowed: true; readonly hops?: number }
  | { readonly allowed: false; readonly reason: string };

const deny = (reason: string): BusDecision => ({ allowed: false, reason });
const allow: BusDecision = { allowed: true };

const ORCHESTRATOR_ONLY: ReadonlySet<AgentBusToolName> = new Set([
  "spawn_thread",
  "start_thread",
  "interrupt_thread",
  "close_thread",
  "list_interactions",
  "answer_interaction",
]);

/** Model-facing catalog. Gateways opt threads in to capabilities that require gateway support. */
export function agentBusToolsFor(
  depth: number,
  hasDelegatingBot = false,
  enableWorktreeSwitch = false,
  enablePluginProposal = false,
): AgentBusToolName[] {
  return AGENT_BUS_TOOL_NAMES.filter(
    (name) =>
      (name !== "message_delegating_bot" || hasDelegatingBot) &&
      (name !== "switch_worktree" || enableWorktreeSwitch) &&
      (name !== "propose_plugin" || enablePluginProposal) &&
      (depth === 0 || !ORCHESTRATOR_ONLY.has(name)),
  );
}

export function authorizeBusCall(
  call: AgentBusCall,
  facts: BusFacts,
  limits: BusLimits = DEFAULT_BUS_LIMITS,
): BusDecision {
  const { caller } = facts;

  if (call.tool === "message_delegating_bot" && !caller.hasDelegatingBot)
    return deny("This thread has no delegating bot.");

  if (caller.depth !== 0 && ORCHESTRATOR_ONLY.has(call.tool)) {
    return deny(`${call.tool} is not available in side threads; ask your parent thread with send_message`);
  }

  switch (call.tool) {
    case "propose_plugin":
      return caller.archived || caller.hasDelegatingBot || facts.callerRestricted
        ? deny("Plugin proposals require a private thread.")
        : allow;
    case "switch_worktree":
      if (caller.archived) return deny("This thread is archived. Unarchive it to switch worktrees.");

      if (facts.callerPermissionMode === "read_only")
        return deny("This turn is read only. Switch worktrees in a turn with write access.");

      return call.args.continuation ? hopsDecision(facts, limits, false) : allow;
    case "show_images":
    case "show_model":
    case "show_video":
    case "import_image_reply":
    case "render_visual":
    case "render_html":
    case "list_project_secrets":
    case "request_secret":
    case "update_tasks":
      return caller.archived ? deny("this thread is archived") : allow;
    case "message_delegating_bot":
    case "ask_user":
      if (caller.archived) return deny("this thread is archived");

      return hopsDecision(facts, limits, false);
    case "read_provider_history":
    case "get_answers":
      return allow;
    case "list_agents":
      return facts.callerRestricted && (call.args.project !== undefined || call.args.worker !== undefined)
        ? deny("Placement discovery is unavailable in restricted threads.")
        : allow;
    case SETTINGS_GUIDE_TOOL:
    case "list_threads":
    case "list_interactions":
    case "list_schedules":
      return allow;

    case "spawn_thread":
      return authorizeSpawn(call, facts, limits);

    case "start_thread": {
      if (caller.archived) return deny("this thread is archived");

      if (facts.callerRestricted) return deny("Restricted threads cannot start independent threads.");

      const permissionProblem = startPermissionProblem(call.args.permission_mode, facts);

      return permissionProblem ? deny(permissionProblem) : hopsDecision(facts, limits, call.args.notify);
    }

    case "send_message": {
      const target = sameOwner(facts, call.args.thread_id);

      if (Result.isFailure(target)) return deny(target.failure);

      if (target.success.archived) return deny("target thread is archived");

      return hopsDecision(facts, limits, call.args.notify);
    }

    case "wait_threads": {
      for (const id of call.args.thread_ids) {
        const target = sameOwner(facts, id);

        if (Result.isFailure(target)) return deny(target.failure);

        if (target.success.rootId !== caller.rootId && target.success.startedByThreadId !== caller.id)
          return deny(`thread ${id} not found in your thread tree or among threads you started`);
      }

      return allow;
    }

    case "get_thread":
    case "read_thread": {
      const id = call.args.thread_id ?? caller.id;

      if (call.tool === "read_thread" && id === caller.id)
        return call.args.view === "items" ? deny("Use the messages view to read your own thread.") : allow;
      const target = sameOwner(facts, id);

      return Result.isFailure(target) ? deny(target.failure) : allow;
    }

    case "interrupt_thread":
    case "close_thread": {
      const target = descendant(facts, call.args.thread_id);

      return Result.isFailure(target) ? deny(target.failure) : allow;
    }

    case "answer_interaction":
      return authorizeAnswer(call, facts);

    case "schedule_wakeup":
      return authorizeWakeup(call, facts, limits);

    case "schedule_recurring":
      return authorizeRecurring(call, facts, limits);

    // The thread's own background tasks; another thread's like get_thread (read: same owner) and interrupt_thread (stop: descendants).
    case "list_background_tasks":
    case "get_background_task": {
      const id = call.args.thread_id;

      if (id === undefined || id === caller.id) return allow;
      const target = sameOwner(facts, id);

      return Result.isFailure(target) ? deny(target.failure) : allow;
    }

    case "stop_background_task": {
      const id = call.args.thread_id;

      if (id === undefined || id === caller.id) return allow;
      const target = descendant(facts, id);

      return Result.isFailure(target) ? deny(target.failure) : allow;
    }

    case "link_pull_request":
      return caller.archived ? deny("this thread is archived") : allow;
    // CI watches of the caller's own linked pull requests; the gateway scopes them to the calling thread.
    case "watch_pr_checks":
      if (caller.archived) return deny("this thread is archived");

      return hopsDecision(facts, limits, false);
    case "list_pr_watches":
    case "cancel_pr_watch":
      return allow;

    case "cancel_schedule": {
      const schedule = facts.schedule;

      if (!schedule || schedule.id !== call.args.schedule_id)
        return deny(`schedule ${call.args.schedule_id} not found`);

      if (schedule.threadId === caller.id) return allow;
      const owner = descendant(facts, schedule.threadId);

      return Result.isFailure(owner) ? deny(`schedule ${schedule.id} not found`) : allow;
    }
  }
}

type CallOf<K extends AgentBusCall["tool"]> = Extract<AgentBusCall, { readonly tool: K }>;

/** Reserve a notification hop too, so admitted work can always report its result. */
function hopsDecision(facts: BusFacts, limits: BusLimits, notify: boolean | undefined): BusDecision {
  const nextHops = facts.callerHops + 1;

  return nextHops > limits.maxHops || ((notify ?? true) && nextHops + 1 > limits.maxHops)
    ? deny(`This automated conversation reached its limit (${limits.maxHops} steps). Send a new message to continue.`)
    : { allowed: true, hops: nextHops };
}

function authorizeSpawn(call: CallOf<"spawn_thread">, facts: BusFacts, limits: BusLimits): BusDecision {
  const { caller } = facts;

  if (caller.archived) return deny("this thread is archived");

  if (caller.depth + 1 > limits.maxDepth) return deny("side threads cannot start further side threads");

  if (facts.callerChildren >= limits.maxChildrenPerThread) {
    return deny(`side thread limit (${limits.maxChildrenPerThread}) reached; close finished threads first`);
  }

  if (facts.activeInTree >= limits.maxActiveThreadsPerTree) {
    return deny(`too many active threads in this tree (${limits.maxActiveThreadsPerTree})`);
  }

  if (call.args.fork && call.args.role) return deny("A named project role requires a fresh side thread. Omit fork.");

  const forkProblem = call.args.fork && sessionForkProblem(caller.provider);

  if (forkProblem) return deny(forkProblem);

  if (call.args.fork && facts.spawnProvider !== undefined && facts.spawnProvider !== caller.provider) {
    return deny(`fork keeps the provider: ${caller.provider} cannot fork into ${facts.spawnProvider}`);
  }

  if (call.args.fork && facts.spawnInstance !== undefined && facts.spawnInstance !== (caller.instance ?? "native")) {
    return deny(
      `fork keeps the provider: ${caller.provider}/${caller.instance ?? "native"} cannot fork into ${caller.provider}/${facts.spawnInstance}`,
    );
  }

  const permissionProblem = startPermissionProblem(call.args.permission_mode, facts);

  return permissionProblem
    ? deny(`${permissionProblem}; a subagent cannot get more permissions than you`)
    : hopsDecision(facts, limits, call.args.notify);
}

function startPermissionProblem(wanted: SpawnPermissionMode | undefined, facts: BusFacts): string | undefined {
  const ceiling = facts.callerPermissionMode ?? "ask";

  return wanted !== undefined && permissionRank(wanted) > permissionRank(ceiling)
    ? `permission_mode ${wanted} is broader than yours (${ceiling})`
    : undefined;
}

function authorizeAnswer(call: CallOf<"answer_interaction">, facts: BusFacts): BusDecision {
  const interaction = facts.interaction;

  if (!interaction || interaction.id !== call.args.request_id)
    return deny(`interaction ${call.args.request_id} not found`);
  const owner = descendant(facts, interaction.threadId);

  if (Result.isFailure(owner)) return deny(`interaction ${interaction.id} not found`);

  if (interaction.routedTo !== "parent") return deny("this interaction is answered by the user");

  if (interaction.status !== "pending") return deny(`interaction is already ${interaction.status}`);
  const { response } = call.args;

  if (interaction.kind === "permission" && response === "answer") return deny("permission prompts take allow or deny");

  if (interaction.kind !== "permission" && (response === "allow" || response === "deny")) {
    return deny(`${interaction.kind} takes answer or cancel`);
  }

  if (response === "answer" && call.args.answer_json === undefined) return deny("answer requires answer_json");

  return allow;
}

function authorizeWakeup(call: CallOf<"schedule_wakeup">, facts: BusFacts, limits: BusLimits): BusDecision {
  const target = scheduleTarget(facts, call.args.thread_id, limits);

  if (Result.isFailure(target)) return deny(target.failure);
  const { delay_seconds: delay, at } = call.args;

  if ((delay === undefined) === (at === undefined)) return deny("set exactly one of delay_seconds or at");

  if (at !== undefined) {
    const when = Date.parse(at);

    if (Number.isNaN(when)) return deny("at must be an ISO 8601 time");
    const ahead = (when - facts.now.getTime()) / 1000;

    if (ahead < 60 || ahead > 7 * 24 * 3600) return deny("at must be between 1 minute and 7 days from now");
  }

  return hopsDecision(facts, limits, false);
}

function authorizeRecurring(call: CallOf<"schedule_recurring">, facts: BusFacts, limits: BusLimits): BusDecision {
  const target = scheduleTarget(facts, call.args.thread_id, limits);

  if (Result.isFailure(target)) return deny(target.failure);
  const cron = checkCron(call.args.cron, limits.minCronMinutes);

  if (cron) return deny(cron);

  if (call.args.timezone !== undefined && !isTimeZone(call.args.timezone))
    return deny(`unknown time zone ${call.args.timezone}`);

  // Agents may not create open-ended schedules; users can, from the UI.
  if (call.args.until === undefined && call.args.max_runs === undefined) return deny("set until or max_runs");

  if (call.args.until !== undefined) {
    const until = Date.parse(call.args.until);

    if (Number.isNaN(until)) return deny("until must be an ISO 8601 time");

    if (until <= facts.now.getTime()) return deny("until is in the past");

    if (until - facts.now.getTime() > limits.maxRecurringDays * 24 * 3600 * 1000) {
      return deny(`until must be within ${limits.maxRecurringDays} days`);
    }
  }

  return hopsDecision(facts, limits, false);
}

/** read_only < ask < accept_edits < full_auto: how much a thread may do without a human answer. */
export function permissionRank(mode: SpawnPermissionMode): number {
  return SPAWN_PERMISSION_MODES.indexOf(mode);
}

/** Target in the caller's tree, or the reason why not. Unknown and foreign threads look the same. */
function inTree(facts: BusFacts, id: string): Result.Result<ThreadNode, string> {
  if (id === facts.caller.id) return Result.fail("a thread cannot address itself");
  const target = facts.targets.get(id);

  if (!target || target.rootId !== facts.caller.rootId)
    return Result.fail(`thread ${id} not found in your thread tree`);

  return Result.succeed(target);
}

/** Any thread of the caller's owner (the user writes to any of them; so may their agents), or the reason why not. */
function sameOwner(facts: BusFacts, id: string): Result.Result<ThreadNode, string> {
  if (id === facts.caller.id) return Result.fail("a thread cannot address itself");
  const target = facts.targets.get(id);

  if (!target || target.ownerId !== facts.caller.ownerId) return Result.fail(`thread ${id} not found`);

  return Result.succeed(target);
}

function descendant(facts: BusFacts, id: string): Result.Result<ThreadNode, string> {
  const target = inTree(facts, id);

  if (Result.isFailure(target)) return target;

  if (!target.success.ancestorIds.includes(facts.caller.id))
    return Result.fail("you can only control threads you spawned");

  return target;
}

function scheduleTarget(facts: BusFacts, id: string | undefined, limits: BusLimits): Result.Result<ThreadNode, string> {
  const target = id === undefined || id === facts.caller.id ? Result.succeed(facts.caller) : descendant(facts, id);

  if (Result.isFailure(target)) return target;

  if (target.success.archived) return Result.fail("target thread is archived");

  if ((facts.targetSchedules ?? 0) >= limits.maxSchedulesPerThread) {
    return Result.fail(`schedule limit (${limits.maxSchedulesPerThread}) reached for this thread`);
  }

  return target;
}

/**
 * Basic shape check of a five-field cron expression and of the minute step.
 * The gateway computes next runs with a cron library and enforces the minimum interval precisely.
 */
function checkCron(cron: string, minMinutes: number): string | undefined {
  const fields = cron.trim().split(/\s+/);

  if (fields.length !== 5) return "cron must have five fields (minute hour day month weekday)";

  if (!fields.every((f) => /^[\d*,/\-A-Za-z]+$/.test(f))) return "cron contains invalid characters";
  const minute = fields[0] ?? "";

  if (minute === "*") return `cron runs every minute; the minimum interval is ${minMinutes} minutes`;
  const step = /^\*\/(\d+)$/.exec(minute);

  if (step && Number(step[1]) < minMinutes) return `cron interval is below ${minMinutes} minutes`;

  return undefined;
}

function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });

    return true;
  } catch {
    return false;
  }
}
