import type { SqliteObservation } from "../index.ts";
import { ReadChannel } from "./channel.ts";

// One shared startup per client. An interrupted read is never replayed in a new
// snapshot. Future callers can use the normal readers while this host recovers.
export class ReadWorkerHost {
  #opening: Promise<ReadChannel | undefined> | undefined;
  #live: ReadChannel | undefined;
  #retryAt = 0;
  #warned = false;
  #closed = false;

  constructor(
    private path: string,
    private sourceId: string,
    private retryMs: number,
    private observer?: SqliteObservation,
  ) {}

  #unavailable(message: string) {
    this.#retryAt = performance.now() + this.retryMs;

    if (this.#warned) return;
    this.#warned = true;
    console.warn("SQLite read worker unavailable. Using the gateway SQLite connections.", message);
  }

  async get() {
    if (this.#closed) throw new Error("SQLite read worker closed");
    const live = this.#live;

    if (live?.failed) {
      this.#live = undefined;
      this.observer?.workerCapacity?.(0);
      this.#unavailable(live.failed.message);
      await live.close();

      return undefined;
    }

    if (live || performance.now() < this.#retryAt) return live;

    return (this.#opening ??= ReadChannel.open(this.path, this.sourceId)
      .then((ch) => {
        this.#live = ch;
        this.#warned = false;
        this.observer?.workerCapacity?.(1);

        return ch;
      })
      .catch((error) => {
        this.#unavailable(error instanceof Error ? error.message : String(error));

        return undefined;
      })
      .finally(() => {
        this.#opening = undefined;
      }));
  }

  async close() {
    this.#closed = true;
    await this.#opening;

    try {
      await this.#live?.close();
    } finally {
      this.#live = undefined;
      this.observer?.workerCapacity?.(0);
    }
  }
}
