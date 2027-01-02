import { compactStorage } from "./storage-compaction.ts";
import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import type { gatewayRuntime } from "../runtime.ts";
import { pruneDatabase } from "./prune.ts";
import { notifyDraftOwner } from "../drafts/events.ts";

/** The DB row schedules work across instances; the timer only wakes an idle process. */
export class DatabaseMaintenance {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #compaction: ReturnType<typeof setTimeout> | undefined;
  #packing: Promise<void> | undefined;
  #running: Promise<void> | undefined;

  constructor(
    readonly runtime: ReturnType<typeof gatewayRuntime>,
    readonly owner: string,
    readonly threadsChanged?: (ids: readonly string[]) => Promise<void>,
  ) {}

  start() {
    if (!this.#timer) this.#schedulePrune(5_000);

    if (!this.#compaction) this.#scheduleCompaction(5_000);
  }

  #schedulePrune(delay: number) {
    this.#timer = detachDatabaseScope(() =>
      setTimeout(() => {
        const start = performance.now();
        this.#running = runDatabase(this.runtime, pruneDatabase(this.owner, this.threadsChanged))
          .catch(() => {
            console.warn("Database maintenance deferred; durable progress will retry");

            return 0;
          })
          .then((touched) => {
            // Follow the one-second lease while catching up. Leave more time for
            // interactive writes after a slow batch, up to the normal idle interval.
            const pause = Math.max(1_000, 4 * (performance.now() - start));

            if (this.#timer) this.#schedulePrune(touched ? Math.min(5_000, pause) : 5_000);

            if (touched) notifyDraftOwner(this.runtime, this.owner);
          });
      }, delay),
    );
    this.#timer.unref();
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
    clearTimeout(this.#timer);
    this.#timer = undefined;
    clearTimeout(this.#compaction);
    this.#compaction = undefined;
    await Promise.all([this.#running, this.#packing]);
  }
}
