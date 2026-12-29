import { Schema } from "effect";

export const WATCHDOG_TARGET_KINDS = ["task", "command", "pid"] as const;

export type WatchdogTargetKind = (typeof WATCHDOG_TARGET_KINDS)[number];

export const WATCHDOG_TRIGGER_EVENTS = ["exit", "stdout_match", "stdout_change"] as const;

export type WatchdogTriggerEvent = (typeof WATCHDOG_TRIGGER_EVENTS)[number];

export const WATCHDOG_MATCH_MODES = ["substring", "regex"] as const;

export type WatchdogMatchMode = (typeof WATCHDOG_MATCH_MODES)[number];

export const WATCHDOG_STATUSES = ["active", "ended", "cancelled", "failed"] as const;

export type WatchdogStatus = (typeof WATCHDOG_STATUSES)[number];

export const WATCHDOG_NOTE_EVENTS = [
  "stdout_match",
  "stdout_change",
  "exit",
  "timeout",
  "error",
  "worker_restart",
  "worker_shutdown",
  "worker_update",
  "worker_lost",
] as const;

export type WatchdogNoteEvent = (typeof WATCHDOG_NOTE_EVENTS)[number];

export const WATCHDOG_LIMITS = {
  maxActivePerThread: 10,
  maxPatternLength: 256,
  maxLabelLength: 120,
  maxPromptLength: 2000,
  maxCommandLength: 16 * 1024,
  maxLineMatchLength: 4096,
  maxMatchedLineChars: 500,
  maxOutputTailChars: 8192,
  maxRingBufferChars: 64 * 1024,
  minDebounceMs: 200,
  maxDebounceMs: 60_000,
  defaultDebounceMs: 2000,
  minCooldownSeconds: 1,
  maxCooldownSeconds: 3600,
  defaultCooldownSeconds: 10,
  minTimeoutMinutes: 1,
  maxTimeoutMinutes: 1440,
  defaultTimeoutMinutes: 120,
  maxTriggersLimit: 50,
} as const;

export const ProcessWatchdogNoteSchema = Schema.Struct({
  watchdogId: Schema.String,
  label: Schema.String,
  targetKind: Schema.Literals(WATCHDOG_TARGET_KINDS),
  targetTaskId: Schema.optionalKey(Schema.String),
  command: Schema.optionalKey(Schema.String),
  pid: Schema.optionalKey(Schema.Number),
  event: Schema.Literals(WATCHDOG_NOTE_EVENTS),
  reason: Schema.optionalKey(Schema.String),
  watching: Schema.Boolean,
  exitCode: Schema.optionalKey(Schema.Number),
  matchedLine: Schema.optionalKey(Schema.String),
  outputTail: Schema.optionalKey(Schema.String),
  triggerCount: Schema.Number,
  maxTriggers: Schema.Number,
  prompt: Schema.optionalKey(Schema.String),
});

export type ProcessWatchdogNote = Schema.Schema.Type<typeof ProcessWatchdogNoteSchema>;

export interface CompiledWatchdogMatcher {
  readonly test: (line: string) => boolean;
}

const NESTED_QUANTIFIER = /(\([^)]*[+*?][^)]*\)|\[[^\]]+\][+*?]|\\.|[^\\()[\]])[+*]\s*\)?[+*?]|\([^)]*\|[^)]*\)[+*]/;
const BACKREFERENCE = /\\[1-9]/;

/** Reject syntax errors and patterns with common catastrophic backtracking constructs. */
export function watchdogRegexProblem(pattern: string): string | undefined {
  if (!pattern) return "pattern cannot be empty";

  if (pattern.length > WATCHDOG_LIMITS.maxPatternLength)
    return `pattern exceeds ${WATCHDOG_LIMITS.maxPatternLength} characters`;

  if (BACKREFERENCE.test(pattern)) return "regex backreferences are not allowed in watchdog patterns";

  if (NESTED_QUANTIFIER.test(pattern))
    return "regex pattern uses nested quantifiers; simplify it or use match_mode 'substring'";

  try {
    new RegExp(pattern);
  } catch (error) {
    return error instanceof Error ? `invalid regex: ${error.message}` : "invalid regex pattern";
  }

  return undefined;
}

export function compileWatchdogMatcher(pattern: string, mode: WatchdogMatchMode): CompiledWatchdogMatcher {
  if (mode === "regex") {
    const problem = watchdogRegexProblem(pattern);

    if (problem) throw new Error(problem);
    const regex = new RegExp(pattern);

    return {
      test(line: string) {
        const bounded =
          line.length > WATCHDOG_LIMITS.maxLineMatchLength ? line.slice(-WATCHDOG_LIMITS.maxLineMatchLength) : line;

        return regex.test(bounded);
      },
    };
  }

  return {
    test(line: string) {
      return line.includes(pattern);
    },
  };
}

export interface StdoutPushResult {
  readonly changed: boolean;
  readonly matchedLine?: string;
}

/**
 * Stateful stdout chunk processor: tracks a bounded tail and matches complete or
 * chunk-spanning lines without unbounded memory growth.
 */
export class StdoutStreamMatcher {
  readonly #matcher: CompiledWatchdogMatcher | undefined;
  readonly #tailLimit: number;
  #pending = "";
  #tail = "";

  constructor(matcher?: CompiledWatchdogMatcher, tailLimit: number = WATCHDOG_LIMITS.maxOutputTailChars) {
    this.#matcher = matcher;
    this.#tailLimit = tailLimit;
  }

  get tail(): string {
    return this.#tail;
  }

  /** Feed a new stdout chunk. Returns the first matching line found in complete lines, if any. */
  push(chunk: string): StdoutPushResult {
    if (!chunk) return { changed: false };
    this.#appendTail(chunk);

    if (!this.#matcher) return { changed: true };

    const normalized = chunk.replace(/\r\n?/g, "\n");
    const combined = this.#pending + normalized;
    const parts = combined.split("\n");
    const trailing = parts.pop() ?? "";
    this.#pending =
      trailing.length > WATCHDOG_LIMITS.maxLineMatchLength
        ? trailing.slice(-WATCHDOG_LIMITS.maxLineMatchLength)
        : trailing;

    for (const line of parts) {
      if (this.#matcher.test(line)) return { changed: true, matchedLine: clipLine(line) };
    }

    // Match immediately on long/prompt lines that haven't printed a newline yet.
    if (this.#pending && this.#matcher.test(this.#pending)) {
      const matched = clipLine(this.#pending);
      this.#pending = "";

      return { changed: true, matchedLine: matched };
    }

    return { changed: true };
  }

  /** Flush any trailing partial line before process exit. */
  flush(): string | undefined {
    const trailing = this.#pending;
    this.#pending = "";

    if (!trailing || !this.#matcher) return undefined;

    return this.#matcher.test(trailing) ? clipLine(trailing) : undefined;
  }

  #appendTail(chunk: string): void {
    const next = this.#tail + chunk;
    this.#tail = next.length > this.#tailLimit ? next.slice(-this.#tailLimit) : next;
  }
}

export function clipLine(text: string): string {
  const clean = text.replace(/\r?\n/g, " ").trim();

  return clean.length > WATCHDOG_LIMITS.maxMatchedLineChars
    ? `${clean.slice(0, WATCHDOG_LIMITS.maxMatchedLineChars - 1)}…`
    : clean;
}

export function clipOutputTail(text: string, maxChars: number = WATCHDOG_LIMITS.maxOutputTailChars): string {
  if (text.length <= maxChars) return text;

  return text.slice(-maxChars);
}

export function watchdogTitle(watchdog: {
  readonly label?: string;
  readonly command?: string;
  readonly targetKind: string;
  readonly targetTaskId?: string;
  readonly pid?: number;
}): string {
  const label = watchdog.label?.trim();

  if (label) return label;

  if (watchdog.command?.trim()) return clipLine(watchdog.command.trim());

  if (watchdog.targetKind === "pid" && watchdog.pid) return `PID ${watchdog.pid}`;

  if (watchdog.targetKind === "task" && watchdog.targetTaskId) return `Task ${watchdog.targetTaskId}`;

  return "Process watchdog";
}

export function watchdogTriggerSummary(watchdog: {
  readonly triggerOn: readonly string[];
  readonly pattern?: string;
  readonly matchMode?: string;
  readonly debounceMs?: number;
}): string {
  const parts: string[] = [];

  for (const trigger of watchdog.triggerOn) {
    if (trigger === "exit") parts.push("on exit");
    else if (trigger === "stdout_match") {
      const sample = watchdog.pattern ? clipLine(watchdog.pattern) : "";
      parts.push(
        sample ? (watchdog.matchMode === "regex" ? `stdout /${sample}/` : `stdout “${sample}”`) : "stdout match",
      );
    } else if (trigger === "stdout_change") {
      parts.push("stdout change");
    }
  }

  return parts.join(" · ") || "on exit";
}

export function watchdogEventSummary(note: {
  readonly event: string;
  readonly exitCode?: number;
  readonly reason?: string;
}): string {
  switch (note.event) {
    case "stdout_match":
      return "Matched stdout";
    case "stdout_change":
      return "Stdout changed";
    case "exit":
      return note.exitCode !== undefined ? `Process exited (code ${note.exitCode})` : "Process exited";
    case "timeout":
      return "Watchdog timed out";
    case "worker_restart":
      return "Worker restarted";
    case "worker_shutdown":
      return "Worker shut down";
    case "worker_update":
      return "Worker updated";
    case "worker_lost":
      return "Worker disconnected";
    case "error":
      return note.reason ? `Watchdog failed: ${note.reason}` : "Watchdog failed";
    default:
      return "Watchdog triggered";
  }
}

export function watchdogStatusLabel(watchdog: {
  readonly status: string;
  readonly endReason?: string;
  readonly exitCode?: number;
}): string {
  if (watchdog.status === "active") return "Watching";

  if (watchdog.status === "cancelled") return "Cancelled";

  switch (watchdog.endReason) {
    case "exit":
      return watchdog.exitCode !== undefined ? `Exited (code ${watchdog.exitCode})` : "Exited";
    case "max_triggers":
      return "Completed";
    case "timeout":
      return "Timed out";
    case "worker_restart":
      return "Worker restarted";
    case "worker_shutdown":
      return "Worker shut down";
    case "worker_update":
      return "Worker updated";
    case "worker_lost":
      return "Worker disconnected";
    case "process_missing":
      return "Process not found";
    default:
      return watchdog.status === "failed" ? "Failed" : "Ended";
  }
}

export function watchdogNoteText(notes: readonly ProcessWatchdogNote[]): string {
  const blocks = notes.map((note) => {
    const name = watchdogTitle(note);
    const headline = watchdogEventSummary(note);

    const lines = [
      `[canopy] Watchdog “${name}” (${note.watchdogId}): ${headline}.`,
      note.targetKind === "command" && note.command ? `Command: ${note.command}` : "",
      note.targetKind === "pid" && note.pid ? `PID: ${note.pid}` : "",
      note.targetKind === "task" && note.targetTaskId ? `Background task: ${note.targetTaskId}` : "",
      note.matchedLine ? `Matched line: ${note.matchedLine}` : "",
      note.reason && note.event !== "error" ? `Reason: ${note.reason}` : "",
      note.watching
        ? `Watchdog remains active (${note.triggerCount}/${note.maxTriggers} wakes used). Use cancel_watchdog to stop it.`
        : `Watchdog ended (${note.triggerCount}/${note.maxTriggers} wakes used).`,
      note.prompt ? `Reminder:\n${note.prompt}` : "",
    ].filter(Boolean);

    if (note.outputTail?.trim()) {
      const tailLines = note.outputTail.trimEnd().split("\n");
      const maxLines = notes.length > 1 ? 15 : 40;
      const shown = tailLines.slice(-maxLines).join("\n");
      lines.push(`Recent output:\n${shown}`);
    }

    return lines.join("\n");
  });

  return blocks.join("\n\n");
}
