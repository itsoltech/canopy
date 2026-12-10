import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import type { gatewayRuntime } from "../runtime.ts";
import { pruneDatabase } from "./prune.ts";
import { notifyDraftOwner } from "../drafts/events.ts";

/** The DB row schedules work across instances; the timer only wakes an idle process. */
export class DatabaseMaintenance {
  #timer: ReturnType<typeof setInterval> | undefined;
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
  }

  async stop() {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }
}
