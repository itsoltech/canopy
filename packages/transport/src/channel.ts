import { Ring } from "./ring.ts";

/**
 * Async queue exposed as a single-consumer AsyncIterable. Optional bounds fail one slow reader.
 * Turns push-style producers into the AsyncIterable shape Connect streams expect.
 * Every [Symbol.asyncIterator]() call returns the same generator, which Connect relies on
 * (it also needs the full generator protocol: next/return/throw).
 */
export class AsyncChannel<T> implements AsyncIterable<T> {
  readonly #buffer = new Ring<{ value: T; bytes: number }>();
  readonly #iterator: AsyncGenerator<T, void, undefined> = this.#drain();
  #wake: (() => void) | undefined;
  #closed = false;
  #error: unknown;
  #bytes = 0;
  #fixedPrefix = 0;
  readonly #writers = new Set<() => boolean>();
  constructor(
    readonly limits?: {
      maxItems: number;
      maxBytes?: number;
      reservedItems?: number;
      reservedBytes?: number;
      sizeOf?: (value: T) => number;
      /** At capacity, return discardable indices and the count of input entries sealed against future pushes. */
      compact?: (pending: readonly T[]) => { removed: ReadonlySet<number>; fixedPrefix: number };
      overflow: () => Error;
    },
  ) {}

  get closed(): boolean {
    return this.#closed;
  }

  get queuedItems(): number {
    return this.#buffer.length;
  }
  get queuedBytes(): number {
    return this.#bytes;
  }

  /** Returns false on overflow or if the channel is already closed. */
  push(value: T, size?: number): boolean {
    if (this.#closed) return false;
    const bytes = size ?? this.limits?.sizeOf?.(value) ?? 1;

    if (
      this.limits &&
      (this.#buffer.length >= this.limits.maxItems || this.#bytes + bytes > (this.limits.maxBytes ?? Infinity))
    ) {
      if (!this.#compact(value, bytes)) {
        this.#buffer.truncate(0);
        this.#bytes = 0;
        this.close(this.limits.overflow());

        return false;
      }
    } else {
      this.#buffer.push({ value, bytes });
      this.#bytes += bytes;
    }

    this.#notify();

    return true;
  }

  #compact(value: T, bytes: number): boolean {
    if (!this.limits?.compact || bytes > (this.limits.maxBytes ?? Infinity)) return false;
    const suffix = [];

    for (let i = this.#fixedPrefix; i < this.#buffer.length; i++) {
      // SAFETY: i is inside the occupied part of the ring.
      suffix.push(this.#buffer.at(i)!);
    }

    suffix.push({ value, bytes });
    const { removed, fixedPrefix } = this.limits.compact(suffix.map((entry) => entry.value));

    if (!removed.size) return false;
    this.#bytes += bytes;
    this.#buffer.truncate(this.#fixedPrefix);

    for (const [index, entry] of suffix.entries()) {
      if (removed.has(index)) this.#bytes -= entry.bytes;
      else {
        this.#buffer.push(entry);

        if (index < fixedPrefix) this.#fixedPrefix++;
      }
    }

    this.#resumeWriters();

    return this.#buffer.length <= this.limits.maxItems && this.#bytes <= (this.limits.maxBytes ?? Infinity);
  }

  /** Lossless producers wait for capacity. Reserved slots remain available to synchronous control frames. */
  async write(value: T, signal: AbortSignal, size?: number): Promise<boolean> {
    const bytes = size ?? this.limits?.sizeOf?.(value) ?? 1;

    const availableBytes = (this.limits?.maxBytes ?? Infinity) - (this.limits?.reservedBytes ?? 0);

    if (this.limits && bytes > availableBytes) throw this.limits.overflow();

    if (this.#closed) return false;
    signal.throwIfAborted();

    const fits = () =>
      !this.limits ||
      (this.#buffer.length < this.limits.maxItems - (this.limits.reservedItems ?? 0) &&
        this.#bytes + bytes <= availableBytes);

    if (!this.#writers.size && fits()) return this.push(value, bytes);

    return new Promise<boolean>((resolve, reject) => {
      const admit = () => {
        if (!this.#closed && !fits()) return false;
        this.#writers.delete(admit);
        signal.removeEventListener("abort", cancel);
        resolve(!this.#closed && this.push(value, bytes));

        return true;
      };

      const cancel = () => {
        this.#writers.delete(admit);
        reject(signal.reason);
        this.#resumeWriters();
      };

      this.#writers.add(admit);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }

  /** Ends the stream. Buffered values are still delivered, then `cause` is thrown if given. */
  close(cause?: unknown): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#error = cause;
    this.#notify();
    this.#resumeWriters();
  }

  /** End a cancelled stream without delivering any queued values. */
  discard(): void {
    this.#buffer.truncate(0);
    this.#bytes = 0;
    this.#fixedPrefix = 0;
    this.close();
  }

  [Symbol.asyncIterator](): AsyncGenerator<T, void, undefined> {
    return this.#iterator;
  }

  /** Let the single consumer take an already buffered matching head without waiting for another write. */
  takeIf(matches: (value: T) => boolean): T | undefined {
    const head = this.#buffer.at(0);

    if (!head || !matches(head.value)) return;

    return this.#shift();
  }

  #shift(): T {
    const entry = this.#buffer.removeHead();
    this.#bytes -= entry.bytes;

    if (this.#fixedPrefix) this.#fixedPrefix--;
    this.#resumeWriters();

    return entry.value;
  }

  async *#drain(): AsyncGenerator<T, void, undefined> {
    try {
      for (;;) {
        if (this.#buffer.length > 0) {
          yield this.#shift();
        } else if (this.#closed) {
          if (this.#error !== undefined) throw this.#error;

          return;
        } else {
          await new Promise<void>((resolve) => (this.#wake = resolve));
        }
      }
    } finally {
      // Consumer stopped early (break/return/throw): drop the rest and refuse new values.
      this.#closed = true;
      this.#buffer.truncate(0);
      this.#bytes = 0;
      this.#resumeWriters();
    }
  }

  #notify(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }

  #resumeWriters(): void {
    for (const resume of this.#writers) if (!resume()) break;
  }
}
