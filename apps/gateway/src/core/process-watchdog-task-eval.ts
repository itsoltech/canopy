import { compileWatchdogMatcher, StdoutStreamMatcher, WATCHDOG_LIMITS } from "@canopy/domain";
import type { ProcessWatchdogRow } from "../store/index.ts";

export interface TaskWatchdogTrigger {
  readonly watchdogId: string;
  readonly threadId: string;
  readonly eventId: string;
  readonly event: "stdout_match" | "stdout_change";
  readonly matchedLine?: string;
  readonly outputTail: string;
}

interface TaskWatchState {
  readonly watchdogId: string;
  readonly threadId: string;
  readonly taskId: string;
  readonly watchesMatch: boolean;
  readonly watchesChange: boolean;
  readonly debounceMs: number;
  readonly cooldownMs: number;
  readonly matcher: StdoutStreamMatcher;
  lastTriggerAt: number;
  lastPreviewAt: number;
  debounceTimer?: ReturnType<typeof setTimeout> | undefined;
  maxWaitTimer?: ReturnType<typeof setTimeout> | undefined;
  cooldownTimer?: ReturnType<typeof setTimeout> | undefined;
  pendingChange: boolean;
}

const PREVIEW_THROTTLE_MS = 2_000;

export class TaskWatchdogEvaluator {
  readonly #states = new Map<string, TaskWatchState>();
  readonly #onTrigger: (trigger: TaskWatchdogTrigger) => void;
  readonly #onOutput: (watchdogId: string, threadId: string, tail: string) => void;

  constructor(callbacks: {
    readonly onTrigger: (trigger: TaskWatchdogTrigger) => void;
    readonly onOutput: (watchdogId: string, threadId: string, tail: string) => void;
  }) {
    this.#onTrigger = callbacks.onTrigger;
    this.#onOutput = callbacks.onOutput;
  }

  feed(watchdog: ProcessWatchdogRow, chunk: string, seq: bigint): void {
    if (!chunk) return;
    const state = this.#ensure(watchdog);
    const result = state.matcher.push(chunk);
    const now = Date.now();

    if (now - state.lastPreviewAt >= PREVIEW_THROTTLE_MS) {
      state.lastPreviewAt = now;
      this.#onOutput(state.watchdogId, state.threadId, state.matcher.tail);
    }

    if (state.watchesMatch && result.matchedLine !== undefined) {
      this.#clearChangeTimers(state);
      this.#emitIfReady(state, "stdout_match", `task_match:${state.watchdogId}:${seq}`, result.matchedLine);

      return;
    }

    if (state.watchesChange && result.changed) {
      state.pendingChange = true;
      this.#scheduleChange(state, seq);
    }
  }

  forget(watchdogId: string): void {
    const state = this.#states.get(watchdogId);

    if (!state) return;
    this.#clearAllTimers(state);
    this.#states.delete(watchdogId);
  }

  forgetTask(threadId: string, taskId: string): void {
    for (const [id, state] of this.#states) {
      if (state.threadId === threadId && state.taskId === taskId) {
        this.#clearAllTimers(state);
        this.#states.delete(id);
      }
    }
  }

  stop(): void {
    for (const state of this.#states.values()) this.#clearAllTimers(state);
    this.#states.clear();
  }

  #ensure(row: ProcessWatchdogRow): TaskWatchState {
    const existing = this.#states.get(row.id);

    if (existing) return existing;

    const watchesMatch = row.trigger_on.includes("stdout_match");
    const watchesChange = row.trigger_on.includes("stdout_change");

    const compiled = watchesMatch && row.pattern ? compileWatchdogMatcher(row.pattern, row.match_mode) : undefined;

    const state: TaskWatchState = {
      watchdogId: row.id,
      threadId: row.thread_id,
      taskId: row.target_task_id ?? "",
      watchesMatch,
      watchesChange,
      debounceMs: row.debounce_ms,
      cooldownMs: row.cooldown_seconds * 1000,
      matcher: new StdoutStreamMatcher(compiled, WATCHDOG_LIMITS.maxOutputTailChars),
      lastTriggerAt: row.last_triggered_at ? row.last_triggered_at.getTime() : 0,
      lastPreviewAt: 0,
      pendingChange: false,
    };

    this.#states.set(row.id, state);

    return state;
  }

  #scheduleChange(state: TaskWatchState, seq: bigint): void {
    if (state.debounceTimer) clearTimeout(state.debounceTimer);
    state.debounceTimer = setTimeout(() => {
      this.#flushChange(state, `task_change:${state.watchdogId}:${seq}:${Date.now()}`);
    }, state.debounceMs);

    if (!state.maxWaitTimer) {
      const maxWait = Math.min(state.debounceMs * 4, 30_000);
      state.maxWaitTimer = setTimeout(() => {
        this.#flushChange(state, `task_change_max:${state.watchdogId}:${seq}:${Date.now()}`);
      }, maxWait);
    }
  }

  #flushChange(state: TaskWatchState, eventId: string): void {
    this.#clearChangeTimers(state);

    if (!state.pendingChange || !this.#states.has(state.watchdogId)) return;
    const waitMs = state.lastTriggerAt ? state.lastTriggerAt + state.cooldownMs - Date.now() : 0;

    if (waitMs > 0) {
      if (!state.cooldownTimer) {
        state.cooldownTimer = setTimeout(() => {
          state.cooldownTimer = undefined;
          this.#flushChange(state, eventId);
        }, waitMs);
      }

      return;
    }

    state.pendingChange = false;
    state.lastTriggerAt = Date.now();
    this.#onTrigger({
      watchdogId: state.watchdogId,
      threadId: state.threadId,
      eventId,
      event: "stdout_change",
      outputTail: state.matcher.tail,
    });
  }

  #emitIfReady(state: TaskWatchState, event: "stdout_match", eventId: string, matchedLine: string): void {
    const now = Date.now();

    if (state.lastTriggerAt && now - state.lastTriggerAt < state.cooldownMs) return;
    state.lastTriggerAt = now;
    this.#onTrigger({
      watchdogId: state.watchdogId,
      threadId: state.threadId,
      eventId,
      event,
      matchedLine,
      outputTail: state.matcher.tail,
    });
  }

  #clearChangeTimers(state: TaskWatchState): void {
    if (state.debounceTimer) {
      clearTimeout(state.debounceTimer);
      state.debounceTimer = undefined;
    }

    if (state.maxWaitTimer) {
      clearTimeout(state.maxWaitTimer);
      state.maxWaitTimer = undefined;
    }
  }

  #clearAllTimers(state: TaskWatchState): void {
    this.#clearChangeTimers(state);

    if (state.cooldownTimer) {
      clearTimeout(state.cooldownTimer);
      state.cooldownTimer = undefined;
    }
  }
}
