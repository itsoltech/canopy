import type { JsonValue } from "@bufbuild/protobuf";
import { ItemDeltaField, ui, type CommandResult, type WatchdogEvent } from "@canopy/contracts";
import { WATCHDOG_NOTE_EVENTS, type WatchdogNoteEvent } from "@canopy/domain";
import type { Effect } from "effect";
import { detachDatabaseScope } from "../database-runner.ts";
import {
  BackgroundTaskStore,
  GatewayStore,
  ProcessWatchdogStore,
  toUiWatchdog,
  type CallSource,
  type ThreadRow,
  type TurnRow,
} from "../store/index.ts";
import type { StoredEvent } from "../store/ingest.ts";
import type { CommandInit } from "../worker-link/index.ts";
import { TaskWatchdogEvaluator, type TaskWatchdogTrigger } from "./process-watchdog-task-eval.ts";
import { createWatchdogTool, summarizeWatchdog, type WatchdogCall } from "./process-watchdog-tools.ts";

export type { WatchdogCall } from "./process-watchdog-tools.ts";

export interface ProcessWatchdogsHost {
  readonly owner: string;
  run<A, E>(effect: Effect.Effect<A, E, ProcessWatchdogStore | BackgroundTaskStore | GatewayStore>): Promise<A>;
  queued(threadId: string, turn: TurnRow): Promise<void>;
  pump(threadId: string): Promise<void>;
  steered(steerId: string): Promise<void>;
  publish(threadId: string, watchdog: ui.ProcessWatchdog): void;
  workerSupportsWatchdogs(workerId: string): boolean;
  sendWorkerCommand(workerId: string, kind: CommandInit, timeoutMs: number, commandId?: string): Promise<CommandResult>;
  log(message: string): void;
  afterCommit(start: () => void): void;
}

const TICK_MS = 5_000;
const STOP_TIMEOUT_MS = 10_000;

function isNoteEvent(value: string): value is WatchdogNoteEvent {
  return WATCHDOG_NOTE_EVENTS.some((event) => event === value);
}

export class ProcessWatchdogs {
  readonly #host: ProcessWatchdogsHost;
  readonly #evaluator: TaskWatchdogEvaluator;
  readonly #delivering = new Map<string, Promise<void>>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #ticking: Promise<void> | undefined;
  #stopped = false;

  constructor(host: ProcessWatchdogsHost) {
    this.#host = host;
    this.#evaluator = new TaskWatchdogEvaluator({
      onTrigger: (trigger) => {
        void detachDatabaseScope(() => this.#handleTaskTrigger(trigger));
      },
      onOutput: (watchdogId, threadId, tail) => {
        void detachDatabaseScope(() => this.#updateOutputTail(watchdogId, threadId, tail));
      },
    });
  }

  async tool(call: WatchdogCall, source: CallSource, caller: ThreadRow, hops: number): Promise<JsonValue> {
    switch (call.tool) {
      case "create_watchdog":
        return createWatchdogTool(this.#host, call.args, source, caller, hops);
      case "list_watchdogs": {
        const rows = await this.#host.run(
          ProcessWatchdogStore.use((s) => s.listForThread(this.#host.owner, caller.id, call.args.status ?? "all")),
        );

        return {
          watchdogs: rows.map(summarizeWatchdog),
          ...(rows.length === 0 && { note: "This thread has no process watchdogs." }),
        };
      }

      case "cancel_watchdog": {
        const cancelled = await this.cancel(caller.id, call.args.watchdog_id, "cancelled_by_agent");

        return {
          watchdog_id: cancelled.id,
          status: cancelled.status,
          cancelled: true,
          note:
            cancelled.targetKind === "command"
              ? "Watchdog cancelled and its background command was asked to stop."
              : "Watchdog cancelled; the underlying process was left running.",
        };
      }
    }
  }

  async cancel(threadId: string, watchdogId: string, reason = "cancelled"): Promise<ui.ProcessWatchdog> {
    const row = await this.#host.run(
      ProcessWatchdogStore.use((s) => s.cancel(this.#host.owner, threadId, watchdogId, reason)),
    );

    this.#evaluator.forget(watchdogId);
    const uiRow = toUiWatchdog(row);
    this.#host.publish(threadId, uiRow);

    if (row.target_kind === "command" || row.target_kind === "pid") {
      await this.#stopOnWorker(threadId, watchdogId, reason);
    }

    return uiRow;
  }

  async listForThread(threadId: string): Promise<ui.ProcessWatchdog[]> {
    const rows = await this.#host.run(
      ProcessWatchdogStore.use((s) => s.listForThread(this.#host.owner, threadId, "all")),
    );

    return rows.map(toUiWatchdog);
  }

  async observeEvents(threadId: string, events: readonly StoredEvent[]): Promise<void> {
    let taskEnded = false;

    for (const stored of events) {
      const { body } = stored.event;

      if (body.case === "itemDelta" && body.value.field === ItemDeltaField.OUTPUT && body.value.chunk) {
        const active = await this.#host.run(
          ProcessWatchdogStore.use((s) => s.activeTaskWatchdogs(threadId, body.value.itemId)),
        );

        for (const watchdog of active) this.#evaluator.feed(watchdog, body.value.chunk, stored.seq);
      } else if (body.case === "itemCompleted" && body.value.item?.content.case === "backgroundTask") {
        this.#evaluator.forgetTask(threadId, body.value.item.itemId);
        taskEnded = true;
      }
    }

    if (taskEnded) {
      const rows = await this.#host.run(
        ProcessWatchdogStore.use((s) => s.listForThread(this.#host.owner, threadId, "all")),
      );

      for (const row of rows) {
        if (row.target_kind === "task") this.#host.publish(threadId, toUiWatchdog(row));
      }

      await this.attempt(threadId);
    }
  }

  async onWorkerEvent(workerId: string, event: WatchdogEvent): Promise<void> {
    const row = await this.#host.run(ProcessWatchdogStore.use((s) => s.get(this.#host.owner, event.watchdogId)));

    if (!row || row.thread_id !== event.threadId) return;
    const thread = await this.#host.run(GatewayStore.use((s) => s.thread(row.thread_id))).catch(() => undefined);

    if (!thread || thread.worker_id !== workerId) return;

    if (event.kind === "output") {
      await this.#updateOutputTail(row.id, row.thread_id, event.outputTail);

      return;
    }

    const noteEvent: WatchdogNoteEvent = isNoteEvent(event.trigger) ? event.trigger : "error";
    const endWatchdog = event.kind === "ended";

    const recorded = await this.#host.run(
      ProcessWatchdogStore.use((s) =>
        s.recordTrigger({
          watchdogId: row.id,
          eventId: event.eventId || `${event.kind}:${row.id}:${event.triggerCount}:${Date.now()}`,
          event: noteEvent,
          ...(event.matchedLine && { matchedLine: event.matchedLine }),
          ...(event.outputTail !== undefined && { outputTail: event.outputTail }),
          ...(event.exitCode !== undefined && { exitCode: event.exitCode }),
          ...(event.reason && { reason: event.reason }),
          endWatchdog,
          ...(noteEvent === "error" && { endStatus: "failed" as const }),
        }),
      ),
    );

    if (recorded.watchdog) {
      this.#host.publish(row.thread_id, toUiWatchdog(recorded.watchdog));

      if (recorded.watchdog.status !== "active" && !endWatchdog) {
        void this.#stopOnWorker(row.thread_id, row.id, "completed");
      }
    }

    if (recorded.noteQueued) await this.deliver(row.thread_id);
  }

  async onWorkerConnected(workerId: string, activeWatchdogIds: readonly string[]): Promise<void> {
    const ended = await this.#host.run(
      ProcessWatchdogStore.use((s) => s.reconcileWorker(this.#host.owner, workerId, activeWatchdogIds)),
    );

    const threads = new Set<string>();

    for (const row of ended) {
      this.#host.publish(row.thread_id, toUiWatchdog(row));
      threads.add(row.thread_id);
    }

    for (const threadId of threads) await this.deliver(threadId);
  }

  async deliver(threadId: string): Promise<void> {
    await this.attempt(threadId).catch((cause: unknown) =>
      this.#host.log(`watchdog notes of thread ${threadId} not delivered: ${describe(cause)}`),
    );
  }

  async attempt(threadId: string): Promise<void> {
    if (this.#stopped) return;
    const previous = this.#delivering.get(threadId);
    const next = (previous ?? Promise.resolve()).catch(() => undefined).then(() => this.#deliver(threadId));
    this.#delivering.set(threadId, next);

    try {
      await next;
    } finally {
      if (this.#delivering.get(threadId) === next) this.#delivering.delete(threadId);
    }
  }

  async release(threadId: string, steerId: string): Promise<boolean> {
    const mine = await this.#host.run(ProcessWatchdogStore.use((s) => s.release(steerId)));

    if (mine && !this.#stopped)
      this.#host.afterCommit(() => {
        void this.deliver(threadId);
      });

    return mine;
  }

  async tick(): Promise<void> {
    const expired = await this.#host.run(ProcessWatchdogStore.use((s) => s.expireDue(this.#host.owner)));

    for (const row of expired) {
      this.#evaluator.forget(row.id);
      this.#host.publish(row.thread_id, toUiWatchdog(row));

      if (row.target_kind === "command" || row.target_kind === "pid") {
        void this.#stopOnWorker(row.thread_id, row.id, "timeout");
      }
    }

    const threads = await this.#host.run(ProcessWatchdogStore.use((s) => s.pendingThreads(this.#host.owner)));

    for (const threadId of threads) {
      if (this.#stopped) return;
      await this.deliver(threadId);
      await this.#host.pump(threadId);
    }
  }

  start(intervalMs = TICK_MS): void {
    this.#stopped = false;

    const run = () => {
      this.#ticking ??= detachDatabaseScope(() =>
        this.tick()
          .catch((cause: unknown) => this.#host.log(`process watchdogs: ${describe(cause)}`))
          .finally(() => {
            this.#ticking = undefined;
          }),
      );
    };

    run();
    this.#timer ??= setInterval(run, intervalMs);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#evaluator.stop();

    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#ticking?.catch(() => undefined);

    while (this.#delivering.size) await Promise.allSettled(this.#delivering.values());
  }

  async #handleTaskTrigger(trigger: TaskWatchdogTrigger): Promise<void> {
    try {
      const recorded = await this.#host.run(
        ProcessWatchdogStore.use((s) =>
          s.recordTrigger({
            watchdogId: trigger.watchdogId,
            eventId: trigger.eventId,
            event: trigger.event,
            ...(trigger.matchedLine && { matchedLine: trigger.matchedLine }),
            outputTail: trigger.outputTail,
          }),
        ),
      );

      if (recorded.watchdog) {
        if (recorded.watchdog.status !== "active") this.#evaluator.forget(recorded.watchdog.id);
        this.#host.publish(trigger.threadId, toUiWatchdog(recorded.watchdog));
      }

      if (recorded.noteQueued) await this.deliver(trigger.threadId);
    } catch (cause) {
      this.#host.log(`task watchdog trigger failed (${trigger.watchdogId}): ${describe(cause)}`);
    }
  }

  async #updateOutputTail(watchdogId: string, threadId: string, tail: string): Promise<void> {
    try {
      const updated = await this.#host.run(ProcessWatchdogStore.use((s) => s.updateOutputTail(watchdogId, tail)));

      if (updated) this.#host.publish(threadId, toUiWatchdog(updated));
    } catch {
      // Best-effort live preview update.
    }
  }

  async #stopOnWorker(threadId: string, watchdogId: string, reason: string): Promise<void> {
    const thread = await this.#host.run(GatewayStore.use((s) => s.thread(threadId))).catch(() => undefined);

    if (!thread?.worker_id || !this.#host.workerSupportsWatchdogs(thread.worker_id)) return;

    await this.#host
      .sendWorkerCommand(
        thread.worker_id,
        {
          case: "stopWatchdog",
          value: { watchdogId, threadId, reason },
        },
        STOP_TIMEOUT_MS,
        Bun.randomUUIDv7(),
      )
      .catch(() => undefined);
  }

  async #deliver(threadId: string): Promise<void> {
    const delivery = await this.#host.run(ProcessWatchdogStore.use((s) => s.deliver(this.#host.owner, threadId)));

    if (delivery.turn) {
      this.#host.log(`process watchdog note for thread ${threadId}: turn ${delivery.turn.id}`);
      await this.#host.queued(threadId, delivery.turn);
    }

    if (delivery.steerId) {
      this.#host.log(`process watchdog note for thread ${threadId}: steer ${delivery.steerId}`);
      await this.#host.steered(delivery.steerId);
    }
  }
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
