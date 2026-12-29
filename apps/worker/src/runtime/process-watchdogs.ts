import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import {
  AgentToolCallSchema,
  PermissionMode,
  WatchdogEventSchema,
  WatchdogStartedSchema,
  type StartWatchdog,
  type StopWatchdog,
  type WatchdogStarted,
} from "@canopy/contracts";
import type { WatchdogMatchMode } from "@canopy/domain";
import type { HostContext } from "./host-context.ts";
import { CommandError } from "./host-types.ts";
import { projectSecretJournalValues, redactSecretText, secretPatterns } from "./project-secret-guard.ts";
import { approveShellRequest, validShellCommand } from "./shell-approval.ts";
import { threadSecretOutputGuard } from "./thread-secrets.ts";
import { prepareSandboxConfig } from "./thread-shell-policy.ts";
import { inspectPid } from "./process-watchdog-pid.ts";
import { startCommandWatchdog, type RunningWatchdogHandle } from "./process-watchdog-command.ts";

interface LiveWatchdog {
  readonly watchdogId: string;
  readonly threadId: string;
  readonly targetKind: "command" | "pid";
  readonly handle: RunningWatchdogHandle;
}

const PID_POLL_MS = 500;

export class ProcessWatchdogsRuntime {
  readonly #live = new Map<string, LiveWatchdog>();

  constructor(readonly ctx: HostContext) {}

  activeIds(): string[] {
    return [...this.#live.keys()];
  }

  async start(request: StartWatchdog): Promise<WatchdogStarted> {
    const existing = this.#live.get(request.watchdogId);

    if (existing) {
      return create(WatchdogStartedSchema, {
        pid: existing.handle.pid,
        processIdentity: existing.handle.processIdentity,
      });
    }

    const { threadId, turnId, targetKind } = request;

    if (this.ctx.state.closedThreads.has(threadId) || this.ctx.state.unloadingThreads.has(threadId))
      throw new CommandError("THREAD_CLOSED", "This thread is closing.", true);

    if (this.ctx.state.secrets.hasPrivateFile(threadId))
      throw new CommandError(
        "WATCHDOG_SECRET_ACTIVE",
        "Process watchdogs cannot start while a private thread secret file is active.",
        true,
      );

    const access = this.ctx.shells.turnAccess(threadId, turnId);

    if (!access)
      throw new CommandError(
        "WATCHDOG_UNAVAILABLE",
        "Process watchdogs require an active turn with local execution permissions.",
        true,
      );

    if (targetKind === "command") return this.#startCommand(request, access);

    if (targetKind === "pid") return this.#startPid(request, access);

    throw new CommandError("INVALID_COMMAND", `Unsupported worker watchdog target: ${targetKind}`, true);
  }

  async stop(request: StopWatchdog): Promise<void> {
    const entry = this.#live.get(request.watchdogId);

    if (!entry || entry.threadId !== request.threadId) return;
    this.#live.delete(request.watchdogId);
    await entry.handle.stop(request.reason || "cancelled", false);
  }

  async closeThread(threadId: string, reason = "thread_closed"): Promise<void> {
    const matching = [...this.#live.values()].filter((entry) => entry.threadId === threadId);

    for (const entry of matching) {
      this.#live.delete(entry.watchdogId);
      await entry.handle.stop(reason, false);
    }
  }

  async shutdown(reason: "worker_shutdown" | "worker_update"): Promise<void> {
    const entries = [...this.#live.values()];
    this.#live.clear();

    await Promise.allSettled(entries.map((entry) => entry.handle.stop(reason, true)));
  }

  async #startCommand(
    request: StartWatchdog,
    access: NonNullable<ReturnType<HostContext["shells"]["turnAccess"]>>,
  ): Promise<WatchdogStarted> {
    const local = access.policy.local;

    if (!local)
      throw new CommandError(
        "WATCHDOG_UNAVAILABLE",
        "Command watchdogs are unavailable in this permission mode on this worker.",
        true,
      );

    if (!validShellCommand(request.command))
      throw new CommandError("INVALID_COMMAND", "Command contains invalid control characters or is empty.", true);

    const cwd = this.ctx.state.cwds.get(request.threadId) ?? access.spec.cwd;

    if (local.ask) {
      const approved = await approveShellRequest(
        this.ctx,
        create(AgentToolCallSchema, {
          callId: request.watchdogId,
          threadId: request.threadId,
          turnId: request.turnId,
          toolName: "create_watchdog",
          argumentsJson: JSON.stringify({ command: request.command }),
        }),
        request.command,
        cwd,
        access.signal,
        "This command will run in the background under a process watchdog.",
      );

      if (!approved) throw new CommandError("PERMISSION_DENIED", "The command watchdog was not approved.", true);

      if (!access.current() || this.ctx.state.secrets.hasPrivateFile(request.threadId))
        throw new CommandError("WATCHDOG_UNAVAILABLE", "Turn state changed before starting the watchdog.", true);
    }

    const sandbox = local.sandbox ? prepareSandboxConfig(cwd, this.ctx.state, local.sandbox) : undefined;
    const matchMode: WatchdogMatchMode = request.matchMode === "regex" ? "regex" : "substring";

    const redact = (text: string) => {
      const safe = threadSecretOutputGuard(request.threadId).redact(text);

      return redactSecretText(safe, secretPatterns(projectSecretJournalValues(request.threadId)));
    };

    const handle = startCommandWatchdog({
      watchdogId: request.watchdogId,
      threadId: request.threadId,
      cwd,
      command: request.command,
      triggerOn: request.triggerOn,
      pattern: request.pattern,
      matchMode,
      debounceMs: request.debounceMs || 2000,
      maxTriggers: request.maxTriggers || 1,
      cooldownSeconds: request.cooldownSeconds || 10,
      includeStderr: request.includeStderr,
      expiresAtMs: Number(request.expiresAtMs),
      ...(sandbox && { sandbox }),
      redact,
      emit: (event) => {
        this.#sendEvent(request.watchdogId, request.threadId, event);
      },
      onDone: () => {
        this.#live.delete(request.watchdogId);
      },
    });

    this.#live.set(request.watchdogId, {
      watchdogId: request.watchdogId,
      threadId: request.threadId,
      targetKind: "command",
      handle,
    });

    return create(WatchdogStartedSchema, { pid: handle.pid, processIdentity: handle.processIdentity });
  }

  async #startPid(
    request: StartWatchdog,
    access: NonNullable<ReturnType<HostContext["shells"]["turnAccess"]>>,
  ): Promise<WatchdogStarted> {
    const mode = access.mode;
    const isFull = mode === PermissionMode.FULL_ACCESS;

    const canAsk =
      mode === PermissionMode.ASK || mode === PermissionMode.ACCEPT_EDITS || mode === PermissionMode.UNSPECIFIED;

    if (!isFull && !canAsk)
      throw new CommandError(
        "WATCHDOG_UNAVAILABLE",
        "PID watchdogs require Full access, Ask, or Accept edits mode (unavailable in Read only or Sandbox).",
        true,
      );

    if (!isFull) {
      const cwd = this.ctx.state.cwds.get(request.threadId) ?? access.spec.cwd;

      const approved = await approveShellRequest(
        this.ctx,
        create(AgentToolCallSchema, {
          callId: request.watchdogId,
          threadId: request.threadId,
          turnId: request.turnId,
          toolName: "create_watchdog",
          argumentsJson: JSON.stringify({ pid: request.pid }),
        }),
        `Watch PID ${request.pid} for exit`,
        cwd,
        access.signal,
        "Observe an existing host process by PID for exit (outside the workspace sandbox). Canopy will never signal or kill this process.",
      );

      if (!approved) throw new CommandError("PERMISSION_DENIED", "The PID watchdog was not approved.", true);

      if (!access.current() || this.ctx.state.secrets.hasPrivateFile(request.threadId))
        throw new CommandError("WATCHDOG_UNAVAILABLE", "Turn state changed before starting the watchdog.", true);
    }

    const initial = inspectPid(request.pid);

    if (initial.status === "missing")
      throw new CommandError("PID_NOT_FOUND", `Process PID ${request.pid} is not running.`, true);

    if (initial.status === "denied")
      throw new CommandError("PID_ACCESS_DENIED", `Permission denied observing process PID ${request.pid}.`, true);

    let closed = false;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (emitEvent?: { readonly trigger: string; readonly reason: string }) => {
      if (closed) return;
      closed = true;

      if (pollTimer) clearInterval(pollTimer);

      if (timeoutTimer) clearTimeout(timeoutTimer);
      this.#live.delete(request.watchdogId);

      if (emitEvent) {
        this.#sendEvent(request.watchdogId, request.threadId, {
          eventId: Bun.randomUUIDv7(),
          kind: "ended",
          trigger: emitEvent.trigger,
          outputTail: "",
          reason: emitEvent.reason,
          triggerCount: 1,
        });
      }
    };

    pollTimer = setInterval(() => {
      const check = inspectPid(request.pid);

      if (check.status === "missing" || (check.status === "alive" && check.identity !== initial.identity)) {
        finish({ trigger: "exit", reason: "exit" });
      } else if (check.status === "denied") {
        finish({ trigger: "error", reason: `Permission denied observing process PID ${request.pid}.` });
      }
    }, PID_POLL_MS);

    const remainingMs = Number(request.expiresAtMs) - Date.now();

    if (remainingMs > 0) {
      timeoutTimer = setTimeout(
        () => {
          finish({ trigger: "timeout", reason: "Watchdog reached its timeout." });
        },
        Math.min(remainingMs, 2_147_000_000),
      );
    }

    const handle: RunningWatchdogHandle = {
      pid: request.pid,
      processIdentity: initial.identity,
      stop: async (reason = "cancelled", notify = false) => {
        // Never signal or kill external PIDs; only stop observing.
        finish(notify ? { trigger: reason, reason } : undefined);
      },
    };

    this.#live.set(request.watchdogId, {
      watchdogId: request.watchdogId,
      threadId: request.threadId,
      targetKind: "pid",
      handle,
    });

    return create(WatchdogStartedSchema, { pid: request.pid, processIdentity: initial.identity });
  }

  #sendEvent(
    watchdogId: string,
    threadId: string,
    event: {
      readonly eventId: string;
      readonly kind: "triggered" | "output" | "ended";
      readonly trigger: string;
      readonly matchedLine?: string;
      readonly outputTail: string;
      readonly exitCode?: number;
      readonly reason?: string;
      readonly triggerCount: number;
    },
  ): void {
    this.ctx.ops.send({
      case: "watchdogEvent",
      value: create(WatchdogEventSchema, {
        eventId: event.eventId,
        watchdogId,
        threadId,
        kind: event.kind,
        trigger: event.trigger,
        matchedLine: event.matchedLine ?? "",
        outputTail: event.outputTail,
        ...(event.exitCode !== undefined && { exitCode: event.exitCode }),
        reason: event.reason ?? "",
        triggerCount: event.triggerCount,
        occurredAt: timestampNow(),
      }),
    });
  }
}
