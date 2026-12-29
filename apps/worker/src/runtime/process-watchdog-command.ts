import { spawn, type ChildProcess } from "node:child_process";
import { basename, isAbsolute } from "node:path";
import { userInfo } from "node:os";
import { terminateProcessTree } from "@canopy/process-governor";
import {
  clipOutputTail,
  compileWatchdogMatcher,
  StdoutStreamMatcher,
  WATCHDOG_LIMITS,
  type WatchdogMatchMode,
} from "@canopy/domain";
import { outsideWorkspace, threadShellEnvironment } from "./thread-shell-environment.ts";
import type { PreparedSandbox } from "./thread-shell-policy.ts";
import { inspectPid } from "./process-watchdog-pid.ts";

export interface CommandWatchdogSpec {
  readonly watchdogId: string;
  readonly threadId: string;
  readonly cwd: string;
  readonly command: string;
  readonly triggerOn: readonly string[];
  readonly pattern: string;
  readonly matchMode: WatchdogMatchMode;
  readonly debounceMs: number;
  readonly maxTriggers: number;
  readonly cooldownSeconds: number;
  readonly includeStderr: boolean;
  readonly expiresAtMs: number;
  readonly sandbox?: PreparedSandbox;
  readonly redact: (text: string) => string;
  readonly emit: (event: CommandWatchdogEmit) => void;
  readonly onDone: () => void;
}

export interface CommandWatchdogEmit {
  readonly eventId: string;
  readonly kind: "triggered" | "output" | "ended";
  readonly trigger: string;
  readonly matchedLine?: string;
  readonly outputTail: string;
  readonly exitCode?: number;
  readonly reason?: string;
  readonly triggerCount: number;
}

export interface RunningWatchdogHandle {
  readonly pid: number;
  readonly processIdentity: string;
  stop(reason?: string, notify?: boolean): Promise<void>;
}

const PREVIEW_THROTTLE_MS = 2_000;

function shellCommandArgv(cwd: string, command: string): readonly [string, ...string[]] {
  if (process.platform === "win32") return ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command];

  const supported = (path: string) =>
    isAbsolute(path) && /^(?:ba|da|z|a)?sh[\d.]*$/.test(basename(path)) && outsideWorkspace(path, cwd);

  const configured = process.env["SHELL"];
  let shell = "/bin/sh";

  if (configured && supported(configured)) shell = configured;
  else {
    try {
      const account = userInfo().shell;

      if (account && supported(account)) shell = account;
    } catch {
      // Ignore missing account info in minimal containers.
    }
  }

  return [shell, "-c", command];
}

class CommandWatchdogSession implements RunningWatchdogHandle {
  readonly pid: number;
  readonly processIdentity: string;
  readonly #spec: CommandWatchdogSpec;
  readonly #child: ChildProcess;
  readonly #matcher: StdoutStreamMatcher;
  readonly #watchesExit: boolean;
  readonly #watchesMatch: boolean;
  readonly #watchesChange: boolean;
  readonly #cooldownMs: number;
  readonly #stderrChunks: string[] = [];
  #stderrLength = 0;
  #closed = false;
  #triggerCount = 0;
  #lastTriggerAt = 0;
  #lastPreviewAt = 0;
  #pendingChange = false;
  #debounceTimer: ReturnType<typeof setTimeout> | undefined;
  #maxWaitTimer: ReturnType<typeof setTimeout> | undefined;
  #cooldownTimer: ReturnType<typeof setTimeout> | undefined;
  #timeoutTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(spec: CommandWatchdogSpec) {
    this.#spec = spec;
    this.#watchesExit = spec.triggerOn.includes("exit");
    this.#watchesMatch = spec.triggerOn.includes("stdout_match");
    this.#watchesChange = spec.triggerOn.includes("stdout_change");
    this.#cooldownMs = spec.cooldownSeconds * 1000;

    const compiled =
      this.#watchesMatch && spec.pattern ? compileWatchdogMatcher(spec.pattern, spec.matchMode) : undefined;

    this.#matcher = new StdoutStreamMatcher(compiled, WATCHDOG_LIMITS.maxOutputTailChars);

    const [cmdExecutable, ...cmdArgs] = shellCommandArgv(spec.cwd, spec.command);
    const argv = spec.sandbox ? [...spec.sandbox.prefix, cmdExecutable, ...cmdArgs] : [cmdExecutable, ...cmdArgs];
    const [executable, ...args] = argv;

    const env = spec.sandbox
      ? { ...threadShellEnvironment(spec.cwd), ...spec.sandbox.env }
      : threadShellEnvironment(spec.cwd);

    this.#child = spawn(executable!, args, {
      cwd: spec.sandbox ? spec.sandbox.launcherCwd : spec.cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });

    if (!this.#child.pid) {
      void spec.sandbox?.cleanup();
      throw new Error("Could not launch watchdog command process.");
    }

    this.pid = this.#child.pid;
    const inspected = inspectPid(this.pid);
    this.processIdentity = inspected.status === "alive" ? inspected.identity : `pid:${this.pid}`;
    this.#attachListeners();
  }

  async stop(reason = "cancelled", notify = false): Promise<void> {
    await this.#finish(
      notify ? { eventId: Bun.randomUUIDv7(), kind: "ended", trigger: reason, reason } : undefined,
      true,
    );
  }

  #attachListeners(): void {
    this.#child.stdout?.setEncoding("utf8");
    this.#child.stdout?.on("data", (chunk: string) => this.#feedOutput(chunk));

    this.#child.stderr?.setEncoding("utf8");
    this.#child.stderr?.on("data", (rawChunk: string) => this.#feedStderr(rawChunk));

    this.#child.on("error", (error) => {
      void this.#finish(
        {
          eventId: Bun.randomUUIDv7(),
          kind: "ended",
          trigger: "error",
          reason: this.#spec.redact(error.message),
        },
        false,
      );
    });

    this.#child.on("close", (code, signal) => this.#onClose(code, signal));

    const remainingMs = this.#spec.expiresAtMs - Date.now();

    if (remainingMs > 0) {
      this.#timeoutTimer = setTimeout(
        () => {
          void this.#finish(
            {
              eventId: Bun.randomUUIDv7(),
              kind: "ended",
              trigger: "timeout",
              reason: "Watchdog reached its timeout.",
            },
            true,
          );
        },
        Math.min(remainingMs, 2_147_000_000),
      );
    }
  }

  #feedStderr(rawChunk: string): void {
    if (this.#closed || !rawChunk) return;

    const chunk = this.#spec.redact(rawChunk);
    this.#stderrChunks.push(chunk);
    this.#stderrLength += chunk.length;

    while (this.#stderrLength > WATCHDOG_LIMITS.maxOutputTailChars && this.#stderrChunks.length > 1) {
      const removed = this.#stderrChunks.shift()!;
      this.#stderrLength -= removed.length;
    }

    if (this.#spec.includeStderr) this.#feedOutput(chunk);
  }

  #feedOutput(rawChunk: string): void {
    if (this.#closed || !rawChunk) return;

    const chunk = this.#spec.redact(rawChunk);
    const result = this.#matcher.push(chunk);
    const now = Date.now();

    if (now - this.#lastPreviewAt >= PREVIEW_THROTTLE_MS) {
      this.#lastPreviewAt = now;
      this.#spec.emit({
        eventId: "",
        kind: "output",
        trigger: "",
        outputTail: this.#matcher.tail,
        triggerCount: this.#triggerCount,
      });
    }

    if (this.#watchesMatch && result.matchedLine !== undefined) {
      this.#pendingChange = false;
      this.#clearChangeTimers();

      if (!this.#lastTriggerAt || now - this.#lastTriggerAt >= this.#cooldownMs) {
        this.#emitTrigger("stdout_match", result.matchedLine);
      }

      return;
    }

    if (this.#watchesChange && result.changed) {
      this.#pendingChange = true;

      if (this.#debounceTimer) clearTimeout(this.#debounceTimer);
      this.#debounceTimer = setTimeout(() => this.#flushChange(), this.#spec.debounceMs);

      if (!this.#maxWaitTimer) {
        const ceiling = Math.min(this.#spec.debounceMs * 4, 30_000);
        this.#maxWaitTimer = setTimeout(() => this.#flushChange(), ceiling);
      }
    }
  }

  #emitTrigger(trigger: "stdout_match" | "stdout_change", matchedLine?: string): void {
    if (this.#closed) return;

    this.#triggerCount++;
    this.#lastTriggerAt = Date.now();

    if (this.#triggerCount >= this.#spec.maxTriggers) {
      void this.#finish(
        {
          eventId: Bun.randomUUIDv7(),
          kind: "ended",
          trigger,
          ...(matchedLine !== undefined && { matchedLine }),
          reason: trigger,
        },
        true,
      );

      return;
    }

    this.#spec.emit({
      eventId: Bun.randomUUIDv7(),
      kind: "triggered",
      trigger,
      ...(matchedLine !== undefined && { matchedLine }),
      outputTail: this.#combinedTail(),
      triggerCount: this.#triggerCount,
    });
  }

  #flushChange(): void {
    this.#clearChangeTimers();

    if (this.#closed || !this.#pendingChange) return;

    const waitMs = this.#lastTriggerAt ? this.#lastTriggerAt + this.#cooldownMs - Date.now() : 0;

    if (waitMs > 0) {
      if (!this.#cooldownTimer) {
        this.#cooldownTimer = setTimeout(() => {
          this.#cooldownTimer = undefined;
          this.#flushChange();
        }, waitMs);
      }

      return;
    }

    this.#pendingChange = false;
    this.#emitTrigger("stdout_change");
  }

  #onClose(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.#closed) return;

    const trailingMatch = this.#watchesMatch ? this.#matcher.flush() : undefined;
    const exitCode = code ?? (signal ? 128 : 0);
    this.#triggerCount++;

    if (trailingMatch && (!this.#watchesExit || this.#triggerCount >= this.#spec.maxTriggers)) {
      void this.#finish(
        {
          eventId: Bun.randomUUIDv7(),
          kind: "ended",
          trigger: this.#watchesExit ? "exit" : "stdout_match",
          matchedLine: trailingMatch,
          exitCode,
          reason: this.#watchesExit ? "exit" : "stdout_match",
        },
        false,
      );

      return;
    }

    if (this.#pendingChange && this.#watchesChange && !this.#watchesExit) {
      void this.#finish(
        {
          eventId: Bun.randomUUIDv7(),
          kind: "ended",
          trigger: "stdout_change",
          exitCode,
          reason: "stdout_change",
        },
        false,
      );

      return;
    }

    void this.#finish(
      {
        eventId: Bun.randomUUIDv7(),
        kind: "ended",
        trigger: "exit",
        ...(trailingMatch && { matchedLine: trailingMatch }),
        exitCode,
        reason: signal ? `exited with signal ${signal}` : "exit",
      },
      false,
    );
  }

  async #finish(
    emitEvent: Omit<CommandWatchdogEmit, "outputTail" | "triggerCount"> | undefined,
    killProcess: boolean,
  ): Promise<void> {
    if (this.#closed) return;

    this.#closed = true;
    this.#clearAllTimers();
    this.#spec.onDone();

    if (emitEvent) {
      this.#spec.emit({
        ...emitEvent,
        outputTail: this.#combinedTail(),
        triggerCount: this.#triggerCount,
      });
    }

    if (killProcess && this.#child.exitCode === null && this.#child.signalCode === null) {
      await terminateProcessTree(this.pid).catch(() => undefined);
    }

    await this.#spec.sandbox?.cleanup().catch(() => undefined);
  }

  #combinedTail(): string {
    if (this.#matcher.tail) return this.#matcher.tail;

    const err = this.#stderrChunks.join("");

    return err ? clipOutputTail(err) : "";
  }

  #clearChangeTimers(): void {
    if (this.#debounceTimer) {
      clearTimeout(this.#debounceTimer);
      this.#debounceTimer = undefined;
    }

    if (this.#maxWaitTimer) {
      clearTimeout(this.#maxWaitTimer);
      this.#maxWaitTimer = undefined;
    }
  }

  #clearAllTimers(): void {
    this.#clearChangeTimers();

    if (this.#cooldownTimer) {
      clearTimeout(this.#cooldownTimer);
      this.#cooldownTimer = undefined;
    }

    if (this.#timeoutTimer) {
      clearTimeout(this.#timeoutTimer);
      this.#timeoutTimer = undefined;
    }
  }
}

export function startCommandWatchdog(spec: CommandWatchdogSpec): RunningWatchdogHandle {
  return new CommandWatchdogSession(spec);
}
