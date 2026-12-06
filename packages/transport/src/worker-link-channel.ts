import { Code, ConnectError } from "@connectrpc/connect";
import { AsyncChannel } from "./channel.ts";

const MiB = 1024 * 1024;
const overflow = () => new ConnectError("WorkerLink queue exhausted", Code.ResourceExhausted);

/** EventAck frames that may pass waiting data frames. The head of the data lane then takes one turn. */
const ACK_RUN = 32;

const controlFrames = new Set([
  "hello",
  "welcome",
  "heartbeat",
  "heartbeatEcho",
  "eventAck",
  "interactionRequest",
  "interactionResponse",
  "commandResult",
  "drain",
  "threadSecretReceipt",
  "cliTools",
  "configApplied",
  "cloneProgress",
  "queryProgress",
]);

/** Each lane can carry one oversized legal RPC message on its own. RPC still enforces the wire limit. */
function lane<T>(maxItems: number, maxBytes: number, reservedItems = 0, reservedBytes = 0) {
  return new AsyncChannel<T>({ maxItems, maxBytes, reservedItems, reservedBytes, overflow });
}

export class WorkerLinkChannel<T extends { payload: { case?: string | undefined } }> implements AsyncIterable<T> {
  readonly #data: AsyncChannel<T>;
  readonly #control = lane<T>(256, 8 * MiB, 128, 4 * MiB);
  readonly #threadFrames = new Map<string, number>();
  readonly #iterator = this.#drain();
  readonly #signal = new AbortController().signal;
  #wake: (() => void) | undefined;
  #cause?: unknown;
  #ackRun = 0;

  constructor(
    readonly sizeOf: (message: T) => number,
    readonly prioritize = true,
    readonly threadOf?: (message: T) => string | undefined,
    /** Bounds of the single FIFO an unprioritized channel uses. */
    fifo = { maxItems: 256, maxBytes: 16 * MiB },
  ) {
    this.#data = prioritize ? lane<T>(1280, 32 * MiB, 1024, 16 * MiB) : lane<T>(fifo.maxItems, fifo.maxBytes);
  }

  get closed() {
    return this.#data.closed;
  }

  get queuedItems() {
    return this.#control.queuedItems + this.#data.queuedItems;
  }

  #lane(message: T, bytes: number) {
    const thread = this.threadOf?.(message);

    if (thread && (message.payload.case === "threadEvent" || bytes >= 64 * 1024 || this.#threadFrames.has(thread))) {
      this.#threadFrames.set(thread, (this.#threadFrames.get(thread) ?? 0) + 1);

      return this.#data;
    }

    // Large command replies carry file/transfer data. They share bulk capacity.
    return this.prioritize &&
      (message.payload.case === "welcome" || (bytes < 64 * 1024 && controlFrames.has(message.payload.case ?? "")))
      ? this.#control
      : this.#data;
  }

  push(message: T) {
    const bytes = this.sizeOf(message);
    const queue = this.#lane(message, bytes);
    const allowance = queue.limits?.reservedBytes || (queue.limits?.maxBytes ?? Infinity);
    const accepted = queue.push(message, Math.min(bytes, allowance));

    if (!accepted && (!this.#data.closed || !this.#control.closed)) this.close(overflow());
    this.#wake?.();

    return accepted;
  }

  async write(message: T, signal = this.#signal, bytes = this.sizeOf(message), lane?: "data") {
    const queue = lane === "data" ? this.#data : this.#lane(message, bytes);
    const available = (queue.limits?.maxBytes ?? Infinity) - (queue.limits?.reservedBytes ?? 0);
    const accepted = await queue.write(message, signal, Math.min(bytes, available));
    this.#wake?.();

    return accepted;
  }

  close(cause?: unknown) {
    this.#cause ??= cause;
    this.#control.close();
    this.#data.close();
    this.#wake?.();
  }

  /**
   * Control frames go first. An ingest that keeps acknowledging would hold commands, config and secrets back for as
   * long as it runs, so once ACK_RUN EventAck frames have passed waiting data, the head of the data lane takes one
   * turn. Other control frames do not count. Each lane keeps its own order.
   */
  takeIf(matches: (value: T) => boolean) {
    const waiting = this.#data.queuedItems > 0;

    if (!waiting) this.#ackRun = 0;

    if (this.#control.queuedItems && this.#ackRun < ACK_RUN) {
      const control = this.#control.takeIf(matches);

      if (waiting && control?.payload.case === "eventAck") this.#ackRun++;

      return control;
    }

    const message = this.#data.takeIf(matches);

    if (message) this.#ackRun = 0;
    const thread = message && this.threadOf?.(message);

    if (thread) {
      const remaining = (this.#threadFrames.get(thread) ?? 1) - 1;

      if (remaining) this.#threadFrames.set(thread, remaining);
      else this.#threadFrames.delete(thread);
    }

    return message;
  }

  [Symbol.asyncIterator]() {
    return this.#iterator;
  }

  async *#drain(): AsyncGenerator<T, void, undefined> {
    try {
      for (;;) {
        const head = this.takeIf(() => true);

        if (head) yield head;
        else if (this.closed) {
          if (this.#cause !== undefined) throw this.#cause;

          return;
        } else {
          await new Promise<void>((resolve) => (this.#wake = resolve));
          this.#wake = undefined;
        }
      }
    } finally {
      this.#control.discard();
      this.#data.discard();
    }
  }
}
