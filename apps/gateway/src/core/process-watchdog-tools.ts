import type { JsonValue } from "@bufbuild/protobuf";
import type { CommandResult } from "@canopy/contracts";
import {
  resolvedWatchdogTriggers,
  WATCHDOG_LIMITS,
  watchdogTitle,
  type AgentBusCall,
  type WatchdogTriggerEvent,
} from "@canopy/domain";
import { PROCESS_WATCHDOGS_CAPABILITY } from "@canopy/domain/release/protocol";
import {
  BackgroundTaskStore,
  ProcessWatchdogStore,
  toUiWatchdog,
  type CallSource,
  type ProcessWatchdogRow,
  type ThreadRow,
} from "../store/index.ts";
import type { ProcessWatchdogsHost } from "./process-watchdogs.ts";

export type WatchdogCall = Extract<AgentBusCall, { tool: "create_watchdog" | "list_watchdogs" | "cancel_watchdog" }>;

const START_TIMEOUT_MS = 135_000;

class Refusal extends Error {
  override readonly name = "Invalid";
}

export function summarizeWatchdog(row: ProcessWatchdogRow) {
  return {
    watchdog_id: row.id,
    target_kind: row.target_kind,
    ...(row.target_task_id && { task_id: row.target_task_id }),
    ...(row.command && { command: row.command }),
    ...(row.pid !== null && { pid: row.pid }),
    label: watchdogTitle({
      label: row.label,
      command: row.command,
      targetKind: row.target_kind,
      ...(row.target_task_id && { targetTaskId: row.target_task_id }),
      ...(row.pid !== null && { pid: row.pid }),
    }),
    trigger_on: [...row.trigger_on],
    ...(row.pattern && { pattern: row.pattern, match_mode: row.match_mode }),
    debounce_ms: row.debounce_ms,
    max_triggers: row.max_triggers,
    cooldown_seconds: row.cooldown_seconds,
    trigger_count: row.trigger_count,
    status: row.status,
    ...(row.end_reason && { end_reason: row.end_reason }),
    ...(row.exit_code !== null && { exit_code: row.exit_code }),
    ...(row.last_matched_line && { last_matched_line: row.last_matched_line }),
    ...(row.output_tail && { output_tail: row.output_tail }),
    created_at: row.created_at.toISOString(),
    expires_at: row.expires_at.toISOString(),
    ...(row.last_triggered_at && { last_triggered_at: row.last_triggered_at.toISOString() }),
    ...(row.ended_at && { ended_at: row.ended_at.toISOString() }),
  };
}

export async function createWatchdogTool(
  host: ProcessWatchdogsHost,
  args: Extract<WatchdogCall, { tool: "create_watchdog" }>["args"],
  source: CallSource,
  caller: ThreadRow,
  hops: number,
): Promise<JsonValue> {
  const triggerOn = resolvedWatchdogTriggers(args);
  const matchMode = args.match_mode ?? "substring";
  const debounceMs = args.debounce_ms ?? WATCHDOG_LIMITS.defaultDebounceMs;
  const maxTriggers = args.max_triggers ?? 1;
  const cooldownSeconds = args.cooldown_seconds ?? WATCHDOG_LIMITS.defaultCooldownSeconds;
  const timeoutMinutes = args.timeout_minutes ?? WATCHDOG_LIMITS.defaultTimeoutMinutes;
  const includeStderr = args.include_stderr ?? false;
  const expiresAt = new Date(Date.now() + timeoutMinutes * 60_000);
  const watchdogId = Bun.randomUUIDv7();

  if (args.task_id !== undefined) {
    return createTaskWatchdog(host, {
      watchdogId,
      taskId: args.task_id,
      ...(args.label !== undefined && { label: args.label }),
      ...(args.prompt !== undefined && { prompt: args.prompt }),
      triggerOn,
      ...(args.pattern !== undefined && { pattern: args.pattern }),
      matchMode,
      debounceMs,
      maxTriggers,
      cooldownSeconds,
      hops,
      expiresAt,
      source,
      caller,
    });
  }

  if (!caller.worker_id || !host.workerSupportsWatchdogs(caller.worker_id)) {
    throw new Refusal(
      `This worker is offline or needs an update (${PROCESS_WATCHDOGS_CAPABILITY}) to run command/PID watchdogs.`,
    );
  }

  const targetKind = args.command !== undefined ? "command" : "pid";

  const created = await host.run(
    ProcessWatchdogStore.use((s) =>
      s.create({
        id: watchdogId,
        ownerUserId: host.owner,
        threadId: caller.id,
        callId: source.callId,
        targetKind,
        ...(args.command !== undefined && { command: args.command }),
        ...(args.pid !== undefined && { pid: args.pid }),
        ...(args.label && { label: args.label }),
        ...(args.prompt && { prompt: args.prompt }),
        triggerOn,
        ...(args.pattern && { pattern: args.pattern }),
        matchMode,
        debounceMs,
        maxTriggers,
        cooldownSeconds,
        includeStderr,
        hops,
        expiresAt,
      }),
    ),
  );

  let startResult: CommandResult;

  try {
    startResult = await host.sendWorkerCommand(
      caller.worker_id,
      {
        case: "startWatchdog",
        value: {
          watchdogId: created.id,
          threadId: caller.id,
          turnId: source.turnId,
          targetKind,
          command: args.command ?? "",
          pid: args.pid ?? 0,
          triggerOn: [...triggerOn],
          pattern: args.pattern ?? "",
          matchMode,
          debounceMs,
          maxTriggers,
          cooldownSeconds,
          includeStderr,
          expiresAtMs: BigInt(expiresAt.getTime()),
        },
      },
      START_TIMEOUT_MS,
      Bun.randomUUIDv7(),
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const failed = await host.run(ProcessWatchdogStore.use((s) => s.failStart(host.owner, created.id, reason)));

    if (failed) host.publish(caller.id, toUiWatchdog(failed));
    throw new Refusal(`Could not start watchdog on worker: ${reason}`);
  }

  if (!startResult.ok) {
    const reason = startResult.errorMessage || startResult.errorCode || "worker refused watchdog";
    const failed = await host.run(ProcessWatchdogStore.use((s) => s.failStart(host.owner, created.id, reason)));

    if (failed) host.publish(caller.id, toUiWatchdog(failed));
    throw new Refusal(reason);
  }

  const started = startResult.watchdogStarted;

  const active =
    (await host.run(
      ProcessWatchdogStore.use((s) =>
        s.setStarted(host.owner, created.id, {
          ...(started?.pid && { pid: started.pid }),
          ...(started?.processIdentity && { processIdentity: started.processIdentity }),
        }),
      ),
    )) ?? created;

  host.publish(caller.id, toUiWatchdog(active));

  return {
    ...summarizeWatchdog(active),
    watching: true,
    note: "Watchdog is active. This thread will be woken automatically when it triggers.",
  };
}

async function createTaskWatchdog(
  host: ProcessWatchdogsHost,
  input: {
    readonly watchdogId: string;
    readonly taskId: string;
    readonly label?: string;
    readonly prompt?: string;
    readonly triggerOn: readonly WatchdogTriggerEvent[];
    readonly pattern?: string;
    readonly matchMode: "substring" | "regex";
    readonly debounceMs: number;
    readonly maxTriggers: number;
    readonly cooldownSeconds: number;
    readonly hops: number;
    readonly expiresAt: Date;
    readonly source: CallSource;
    readonly caller: ThreadRow;
  },
): Promise<JsonValue> {
  const task = await host.run(BackgroundTaskStore.use((s) => s.find(input.caller.id, input.taskId)));

  if (!task)
    throw new Refusal(
      `Background task ${input.taskId} not found in this thread; list_background_tasks shows its tasks.`,
    );

  if (!task.running) {
    const detail = await host.run(BackgroundTaskStore.use((s) => s.get(input.caller.id, task.itemId, 80)));

    return {
      watchdog_id: null,
      watching: false,
      already_ended: true,
      task_id: task.itemId,
      ...(detail && {
        status: detail.status,
        reason: detail.reason,
        ...(detail.exit_code !== undefined && { exit_code: detail.exit_code }),
        output_tail: detail.output,
      }),
      note: "This background task already ended; no watchdog was created.",
    };
  }

  const detail = await host.run(BackgroundTaskStore.use((s) => s.get(input.caller.id, task.itemId, 20)));

  const created = await host.run(
    ProcessWatchdogStore.use((s) =>
      s.create({
        id: input.watchdogId,
        ownerUserId: host.owner,
        threadId: input.caller.id,
        callId: input.source.callId,
        targetKind: "task",
        targetTaskId: task.itemId,
        ...(detail?.command && { command: detail.command }),
        label: input.label ?? detail?.title ?? task.itemId,
        ...(input.prompt && { prompt: input.prompt }),
        triggerOn: input.triggerOn,
        ...(input.pattern && { pattern: input.pattern }),
        matchMode: input.matchMode,
        debounceMs: input.debounceMs,
        maxTriggers: input.maxTriggers,
        cooldownSeconds: input.cooldownSeconds,
        includeStderr: false,
        hops: input.hops,
        expiresAt: input.expiresAt,
      }),
    ),
  );

  host.publish(input.caller.id, toUiWatchdog(created));

  return {
    ...summarizeWatchdog(created),
    watching: true,
    note: "Watchdog is active on this background task. This thread will be woken automatically when it triggers.",
  };
}
