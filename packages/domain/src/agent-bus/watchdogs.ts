import { Schema } from "effect";
import {
  WATCHDOG_LIMITS,
  WATCHDOG_MATCH_MODES,
  WATCHDOG_TRIGGER_EVENTS,
  watchdogRegexProblem,
  type WatchdogTriggerEvent,
} from "../process-watchdog.ts";

/**
 * Agent bus tools for process watchdogs: wake this thread immediately when a watched
 * process exits or its stdout changes/matches, instead of estimating duration with schedule_wakeup.
 */

export const CreateWatchdog = Schema.Struct({
  task_id: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
      description:
        "Existing running background task of this thread (task_id from list_background_tasks). " +
        "Provide exactly one of task_id, command, or pid.",
    }),
  ),
  command: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(WATCHDOG_LIMITS.maxCommandLength)).annotate({
      description:
        "Shell command to launch in the background in this thread's workspace and watch directly " +
        "(works across all providers, including ACP). Provide exactly one of task_id, command, or pid.",
    }),
  ),
  pid: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_147_483_647 })).annotate({
      description:
        "Existing OS process ID on this worker to watch for exit (exit trigger only; requires non-sandboxed access or approval). " +
        "Provide exactly one of task_id, command, or pid.",
    }),
  ),
  on: Schema.optionalKey(
    Schema.Array(Schema.Literals(WATCHDOG_TRIGGER_EVENTS))
      .check(Schema.isMinLength(1), Schema.isMaxLength(3))
      .annotate({
        description:
          "Events that wake this thread: exit (process ends), stdout_match (stdout matches pattern), " +
          "stdout_change (any new stdout output after debounce_ms). Defaults to [stdout_match, exit] if pattern is set, else [exit].",
      }),
  ),
  pattern: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(WATCHDOG_LIMITS.maxPatternLength)).annotate({
      description: "Text or regex to match in stdout (used with stdout_match).",
    }),
  ),
  match_mode: Schema.optionalKey(
    Schema.Literals(WATCHDOG_MATCH_MODES).annotate({
      description: "How pattern is matched: substring (default) or regex.",
    }),
  ),
  debounce_ms: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ minimum: WATCHDOG_LIMITS.minDebounceMs, maximum: WATCHDOG_LIMITS.maxDebounceMs }),
    ).annotate({
      description: "Wait this long in ms after new stdout before waking on stdout_change (default 2000, 200–60000).",
    }),
  ),
  include_stderr: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "For command targets, also feed stderr into stdout_match / stdout_change (default false; stdout only).",
    }),
  ),
  max_triggers: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: WATCHDOG_LIMITS.maxTriggersLimit })).annotate({
      description:
        "Maximum wake-ups before the watchdog stops (default 1 = one-shot; up to 50 for repeated stdout watches).",
    }),
  ),
  cooldown_seconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ minimum: WATCHDOG_LIMITS.minCooldownSeconds, maximum: WATCHDOG_LIMITS.maxCooldownSeconds }),
    ).annotate({
      description: "Minimum seconds between repeated stdout wake-ups when max_triggers > 1 (default 10).",
    }),
  ),
  timeout_minutes: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ minimum: WATCHDOG_LIMITS.minTimeoutMinutes, maximum: WATCHDOG_LIMITS.maxTimeoutMinutes }),
    ).annotate({
      description: "Stop watching after this many minutes (default 120, max 1440).",
    }),
  ),
  label: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(WATCHDOG_LIMITS.maxLabelLength)).annotate({
      description: "Short display label shown in the thread UI.",
    }),
  ),
  prompt: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(WATCHDOG_LIMITS.maxPromptLength)).annotate({
      description: "Reminder or next-step instruction delivered to you when the watchdog wakes this thread.",
    }),
  ),
});

export type CreateWatchdogArgs = Schema.Schema.Type<typeof CreateWatchdog>;

export const ListWatchdogs = Schema.Struct({
  status: Schema.optionalKey(
    Schema.Literals(["active", "all"]).annotate({
      description: "active or all (default: all active and recent ended watchdogs of this thread).",
    }),
  ),
});

export const CancelWatchdog = Schema.Struct({
  watchdog_id: Schema.String.check(Schema.isUUID()).annotate({
    description: "watchdog_id from create_watchdog, list_watchdogs, or a watchdog wake-up note.",
  }),
});

export function resolvedWatchdogTriggers(args: CreateWatchdogArgs): readonly WatchdogTriggerEvent[] {
  if (args.on && args.on.length > 0) return [...new Set(args.on)];

  return args.pattern !== undefined ? ["stdout_match", "exit"] : ["exit"];
}

export function createWatchdogProblem(args: CreateWatchdogArgs): string | undefined {
  const targets = [args.task_id !== undefined, args.command !== undefined, args.pid !== undefined].filter(Boolean);

  if (targets.length !== 1) return "Specify exactly one of task_id, command, or pid.";

  if (args.command !== undefined && !args.command.trim()) return "command cannot be blank.";

  const triggers = resolvedWatchdogTriggers(args);

  if (args.pid !== undefined && triggers.some((t) => t !== "exit"))
    return 'pid watchdogs only support on: ["exit"]; use command or task_id to watch stdout.';

  if (args.pid !== undefined && args.include_stderr) return "include_stderr only applies to command watchdogs.";

  if (args.task_id !== undefined && args.include_stderr) return "include_stderr only applies to command watchdogs.";

  if (triggers.includes("stdout_match")) {
    if (!args.pattern) return "pattern is required when watching stdout_match.";

    if (args.match_mode === "regex") {
      const problem = watchdogRegexProblem(args.pattern);

      if (problem) return problem;
    }
  } else if (args.pattern !== undefined) {
    return "pattern requires stdout_match in on (or omit on to default to [stdout_match, exit]).";
  }

  if ((args.max_triggers ?? 1) > 1 && !triggers.includes("stdout_match") && !triggers.includes("stdout_change"))
    return "max_triggers > 1 requires stdout_match or stdout_change; a process exits at most once.";

  return undefined;
}

export const WATCHDOG_TOOLS = {
  create_watchdog: {
    name: "create_watchdog",
    description:
      "Create a process watchdog that wakes this thread immediately when a process exits or its stdout changes/matches a pattern. " +
      "Use this instead of guessing how long a command or process will take and setting schedule_wakeup. " +
      "Can watch an existing background task (task_id), launch and watch a background command in this workspace (command — write the command so it prints only the signals you care about to stdout), " +
      "or watch an existing OS PID for exit (pid). Default is one-shot; set max_triggers > 1 with cooldown_seconds for repeated stdout wakes.",
    args: CreateWatchdog,
    mutates: true,
  },
  list_watchdogs: {
    name: "list_watchdogs",
    description:
      "List active and recent process watchdogs of this thread, including trigger count, status, matched line, and output tail.",
    args: ListWatchdogs,
    mutates: false,
  },
  cancel_watchdog: {
    name: "cancel_watchdog",
    description:
      "Cancel an active process watchdog of this thread. Stops the owned background process for command watchdogs; stops watching without killing the underlying process for task_id and pid watchdogs.",
    args: CancelWatchdog,
    mutates: true,
  },
} as const;

export type WatchdogToolName = keyof typeof WATCHDOG_TOOLS;

export function isWatchdogTool(name: string): name is WatchdogToolName {
  return Object.hasOwn(WATCHDOG_TOOLS, name);
}
