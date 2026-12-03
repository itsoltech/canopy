import { untilAbort } from "./wait.ts";
import type { ReadBudget } from "./budget.ts";
import { readWorkerResources } from "./resources.ts";
import type { Command, Reply } from "./protocol.ts";

// The desktop build also loads lib.dom, whose Worker omits Bun ref/unref.
type ReadThread = Worker & Pick<Bun.Worker, "ref" | "unref">;

declare const Worker: new (entry: string, options: Bun.WorkerOptions) => ReadThread;

export class ReadChannel {
  readonly #stopped = Promise.withResolvers<void>();
  readonly flag = new Int32Array(new SharedArrayBuffer(4));
  #pending: ReturnType<typeof Promise.withResolvers<Reply>> | undefined;
  #drained = Promise.resolve();
  #closed = false;
  #exited = false;
  #closing: Promise<void> | undefined;
  #failed: Error | undefined;
  #cancel: ((reason: Error) => void) | undefined;

  private constructor(private worker: ReadThread) {
    worker.onmessage = ({ data }: MessageEvent<Reply>) => this.#pending?.resolve(data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.#fail(new Error(event.message || "SQLite read worker failed"));
      this.worker.terminate();
    };

    worker.addEventListener("close", () => {
      this.#exited = true;
      this.#fail(new Error("SQLite read worker exited"));
      this.#stopped.resolve();
    });
  }

  get failed() {
    return this.#failed;
  }

  #fail(error: Error) {
    Atomics.store(this.flag, 0, 1);
    this.#failed = error;
    this.#pending?.reject(error);
  }

  static async open(path: string, sourceId: string) {
    const signal = AbortSignal.timeout(10_000);
    const resources = await untilAbort(readWorkerResources(signal), signal);
    let channel: ReadChannel | undefined;

    const abort = () => {
      if (channel) channel.#fail(new Error("SQLite read worker startup timed out"));
    };

    try {
      channel = new ReadChannel(new Worker(resources.entry, { smol: true, preload: [] }));
      signal.addEventListener("abort", abort, { once: true });
      signal.throwIfAborted();
      const ready = await channel.#send({ kind: "open", path, library: resources.library, flag: channel.flag });

      if (ready.kind !== "ready") throw new Error("Missing SQLite read worker handshake");

      if (ready.sourceId !== sourceId)
        throw new Error(`SQLite source ID mismatch (writer ${sourceId}, reader ${ready.sourceId})`);

      return channel;
    } catch (error) {
      await channel?.close();
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);

      if (resources.entry.startsWith("blob:")) URL.revokeObjectURL(resources.entry);
    }
  }

  async #send(command: Command) {
    if (this.#failed) throw this.#failed;
    const pending = Promise.withResolvers<Reply>();
    this.#pending = pending;
    this.worker.ref();

    try {
      this.worker.postMessage(command);
      const reply = await pending.promise;

      if (reply.kind === "error") throw Object.assign(new Error(reply.message), { code: reply.code });

      return reply;
    } finally {
      this.#pending = undefined;
      this.worker.unref();
    }
  }

  // An expired/abandoned caller can release its lease immediately. The next
  // request must still wait for sqlite3_step to acknowledge the interrupt.
  request(command: Command, budget?: ReadBudget, signal?: AbortSignal) {
    const caller = Promise.withResolvers<Reply>();
    let cancelled = false;

    const cancel = (reason: Error) => {
      if (cancelled) return;
      cancelled = true;

      if (this.#cancel === cancel) Atomics.store(this.flag, 0, 1);
      caller.reject(reason);
    };

    const abort = () => cancel(new Error("SQLite read interrupted"));

    const expire = () => {
      if (budget && !cancelled) cancel(budget.timeout());
    };

    const timer = budget ? setTimeout(expire, Math.max(0, budget.remaining())) : undefined;
    signal?.addEventListener("abort", abort, { once: true });
    this.#drained = this.#drained.then(async () => {
      try {
        if (this.#closed || signal?.aborted) abort();

        if (budget && budget.remaining() <= 0) expire();

        if (cancelled) return;
        this.#cancel = cancel;
        Atomics.store(this.flag, 0, 0);
        const result = await this.#send(command);

        if (budget && budget.remaining() <= 0) expire();
        caller.resolve(result);
      } catch (error) {
        caller.reject(error);
      } finally {
        this.#cancel = undefined;
      }
    });

    return caller.promise.finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    });
  }

  async terminate() {
    if (this.#exited) return;
    Atomics.store(this.flag, 0, 1);
    this.worker.ref();

    try {
      this.worker.terminate();
      await untilAbort(this.#stopped.promise, AbortSignal.timeout(2_000));
    } finally {
      this.worker.unref();
    }
  }

  close() {
    return (this.#closing ??= this.#shutdown());
  }

  async #shutdown() {
    this.#closed = true;
    this.#cancel?.(new Error("SQLite read worker closed"));

    try {
      const signal = AbortSignal.timeout(2_000);
      await untilAbort(this.#drained, signal);

      if (!this.#failed) await untilAbort(this.#send({ kind: "close" }), signal);
    } catch (error) {
      this.#fail(error instanceof Error ? error : new Error(String(error)));
    } finally {
      try {
        await this.terminate();
      } catch (error) {
        console.warn("SQLite read worker did not stop in time.", String(error));
      }
    }
  }
}
