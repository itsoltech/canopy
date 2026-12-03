import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqlError } from "effect/sql";
import { readWorkerResources } from "./resources.ts";
import type { Command, Reply } from "./protocol.ts";

export class ReadChannel {
  readonly #stopped = Promise.withResolvers<void>();
  readonly flag = new Int32Array(new SharedArrayBuffer(4));
  #pending: ReturnType<typeof Promise.withResolvers<Reply>> | undefined;
  #drained = Promise.resolve();
  #closed = false;
  #failed: Error | undefined;
  #cancel: ((reason: Error) => void) | undefined;

  private constructor(
    private worker: Worker,
    private directory: string,
  ) {
    worker.onmessage = ({ data }: MessageEvent<Reply>) => this.#pending?.resolve(data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.#fail(new Error(event.message || "SQLite read worker failed"));
    };

    worker.addEventListener("close", () => {
      this.#fail(new Error("SQLite read worker exited"));
      this.#stopped.resolve();
    });
  }

  #fail(error: Error) {
    this.#failed = error;
    this.#pending?.reject(error);
  }

  static async open(path: string) {
    const directory = mkdtempSync(join(tmpdir(), "canopy-read-worker-"));
    let channel: ReadChannel | undefined;
    let entry: string | undefined;
    let startup: ReturnType<typeof setTimeout> | undefined;

    try {
      const resources = await readWorkerResources(directory);
      entry = resources.entry;
      channel = new ReadChannel(new Worker(entry, { smol: true, preload: [] }), directory);
      const instance = channel;
      startup = setTimeout(() => instance.#fail(new Error("SQLite read worker startup timed out")), 10_000);
      await channel.#send({ kind: "open", path, library: resources.library, flag: channel.flag });

      return channel;
    } catch (error) {
      if (channel) await channel.close();
      else rmSync(directory, { recursive: true, force: true });
      throw error;
    } finally {
      clearTimeout(startup);

      if (entry?.startsWith("blob:")) URL.revokeObjectURL(entry);
    }
  }

  async #send(command: Command) {
    if (this.#failed) throw this.#failed;
    const pending = Promise.withResolvers<Reply>();
    this.#pending = pending;

    try {
      this.worker.postMessage(command);
      const reply = await pending.promise;

      if (reply.kind === "error") throw Object.assign(new Error(reply.message), { code: reply.code });

      return reply;
    } finally {
      this.#pending = undefined;
    }
  }

  // An expired/abandoned caller can release its lease immediately. The next
  // request must still wait for sqlite3_step to acknowledge the interrupt.
  request(command: Command, budget: number, exceeded: () => void, signal?: AbortSignal) {
    const caller = Promise.withResolvers<Reply>();
    let abandoned = false;

    const abort = () => {
      abandoned = true;

      if (this.#cancel === cancel) cancel(new Error("SQLite read interrupted"));
      else caller.reject(new Error("SQLite read interrupted"));
    };

    const cancel = (reason: Error) => {
      Atomics.store(this.flag, 0, 1);
      caller.reject(reason);
    };

    signal?.addEventListener("abort", abort, { once: true });
    this.#drained = this.#drained.then(async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;

      try {
        if (this.#closed || abandoned || signal?.aborted) throw new Error("SQLite read worker unavailable");
        Atomics.store(this.flag, 0, 0);
        this.#cancel = cancel;

        let expired = false;
        const deadline = performance.now() + budget;

        const expire = () => {
          if (expired || abandoned || this.#closed) return;
          expired = true;
          exceeded();
          const message = `SQLite read exceeded its ${budget} ms budget`;
          cancel(
            new SqlError.SqlError({
              reason: new SqlError.StatementTimeoutError({ operation: "execute", message, cause: new Error(message) }),
            }),
          );
        };

        if (budget) timer = setTimeout(expire, budget);
        const result = await this.#send(command);

        if (budget && performance.now() >= deadline) expire();
        caller.resolve(result);
      } catch (error) {
        caller.reject(error);
      } finally {
        clearTimeout(timer);
        this.#cancel = undefined;
        signal?.removeEventListener("abort", abort);
      }
    });

    return caller.promise;
  }

  async close() {
    this.#closed = true;
    this.#cancel?.(new Error("SQLite read worker closed"));

    try {
      await this.#drained;

      if (!this.#failed) await this.#send({ kind: "close" });
    } finally {
      this.worker.terminate();
      await this.#stopped.promise;
      rmSync(this.directory, { recursive: true, force: true });
    }
  }
}
