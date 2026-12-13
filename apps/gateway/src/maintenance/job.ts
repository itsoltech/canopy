import { compactStorage } from "./storage-compaction.ts";
import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import type { gatewayRuntime } from "../runtime.ts";
import { pruneDatabase } from "./prune.ts";
import { notifyDraftOwner } from "../drafts/events.ts";

/** The DB row schedules work across instances; the timer only wakes an idle process. */
export class DatabaseMaintenance {
  #timer: ReturnType<typeof setInterval> | undefined;
  #compaction: ReturnType<typeof setTimeout> | undefined;
  #packing: Promise<void> | undefined;
  #running: Promise<void> | undefined;

  constructor(
    readonly runtime: ReturnType<typeof gatewayRuntime>,
    readonly owner: string,
    readonly threadsChanged?: (ids: readonly string[]) => Promise<void>,
  ) {}

  start() {
    this.#timer ??= detachDatabaseScope(() =>
      setInterval(() => {
        this.#running ??= runDatabase(this.runtime, pruneDatabase(this.owner, this.threadsChanged))
          .then(
            (touched) => {
              if (touched) notifyDraftOwner(this.runtime, this.owner);
            },
            () => {
              console.warn("Database maintenance deferred; durable progress will retry");
            },
          )
          .finally(() => {
            this.#running = undefined;
          });
      }, 5_000),
    );
    this.#timer.unref();

    if (!this.#compaction) this.#scheduleCompaction(5_000);
  }

  #scheduleCompaction(delay: number) {
    this.#compaction = detachDatabaseScope(() =>
      setTimeout(() => {
        this.#packing = runDatabase(this.runtime, compactStorage(this.owner))
          .catch(() => "deferred" as const)
          .then((result) => {
            if (result === "deferred") console.warn("Storage compaction deferred; durable progress will retry");

            if (this.#timer) this.#scheduleCompaction(result === true ? 250 : 5_000);
          });
      }, delay),
    );
    this.#compaction.unref();
  }

  async stop() {
    clearInterval(this.#timer);
    this.#timer = undefined;
    clearTimeout(this.#compaction);
    this.#compaction = undefined;
    await Promise.all([this.#running, this.#packing]);
  }
}
