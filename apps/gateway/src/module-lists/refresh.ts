const maxForegroundBudgetMs = 8_000;
const maxBackgroundBudgetMs = 25_000;

export interface ModuleRefreshOptions {
  readonly foregroundBudgetMs?: number;
  readonly backgroundBudgetMs?: number;
  readonly maxFlights?: number;
}

export interface ModuleRefreshWaitOptions {
  readonly signal?: AbortSignal;
  /** Zero leaves the flight running without waiting for it. */
  readonly foregroundBudgetMs?: number;
}

export interface ModuleRefreshRequestOptions extends ModuleRefreshWaitOptions {
  readonly fresh?: boolean;
  readonly refresh?: boolean;
}

export type ModuleRefreshWait<T> =
  | { readonly status: "completed"; readonly value: T }
  | { readonly status: "refreshing" };

export class ModuleRefreshCapacityError extends Error {
  override readonly name = "ModuleRefreshCapacityError";

  constructor() {
    super("Canopy is busy refreshing other sources.");
  }
}

interface Flight<T> {
  readonly outcome: Promise<T>;
  stop(reason: DOMException): void;
}

export type ModuleRefreshLoader<T> = (signal: AbortSignal) => Promise<T>;

function boundedBudget(value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid module refresh budget");

  return Math.min(value, max);
}

/** One refresh per authorized scope. Callers can leave independently of the gateway-owned work. */
export class ModuleListRefresh<T> {
  readonly #flights = new Map<string, Flight<T>>();
  readonly #running = new Set<Promise<T>>();
  readonly #foregroundBudgetMs: number;
  readonly #backgroundBudgetMs: number;
  readonly #maxFlights: number;
  #disposed?: Promise<void>;

  constructor({
    foregroundBudgetMs = 1_000,
    backgroundBudgetMs = maxBackgroundBudgetMs,
    maxFlights = 256,
  }: ModuleRefreshOptions = {}) {
    if (!Number.isSafeInteger(maxFlights) || maxFlights <= 0)
      throw new RangeError("Invalid module refresh flight limit");

    if (backgroundBudgetMs === 0) throw new RangeError("Module refresh background budget must be positive");
    this.#foregroundBudgetMs = boundedBudget(foregroundBudgetMs, maxForegroundBudgetMs);
    this.#backgroundBudgetMs = boundedBudget(backgroundBudgetMs, maxBackgroundBudgetMs);
    this.#maxFlights = maxFlights;
  }

  /** The loader must honor its signal and check current access immediately before publishing data. */
  start(key: string, load: ModuleRefreshLoader<T>): Promise<T> {
    if (this.#disposed) throw new DOMException("The module list refresh service stopped.", "AbortError");
    const active = this.#flights.get(key);

    if (active) return active.outcome;

    if (this.#running.size >= this.#maxFlights) throw new ModuleRefreshCapacityError();

    const controller = new AbortController();
    const { promise: outcome, resolve, reject } = Promise.withResolvers<T>();

    const task = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();

      return load(controller.signal);
    });

    const timer = setTimeout(() => {
      this.#stop(key, flight, new DOMException("The module list refresh timed out.", "TimeoutError"));
    }, this.#backgroundBudgetMs);

    const flight: Flight<T> = {
      outcome,
      stop(reason) {
        clearTimeout(timer);
        controller.abort(reason);
        reject(reason);
      },
    };

    timer.unref();
    this.#flights.set(key, flight);
    this.#running.add(task);

    const cleanup = () => {
      clearTimeout(timer);
      this.#running.delete(task);

      if (this.#flights.get(key) === flight) this.#flights.delete(key);
    };

    void task.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
    // A background flight may have no waiter when it fails.
    void outcome.catch(() => undefined);

    return outcome;
  }

  async wait(flight: Promise<T>, options: ModuleRefreshWaitOptions = {}): Promise<ModuleRefreshWait<T>> {
    const { signal, foregroundBudgetMs = this.#foregroundBudgetMs } = options;

    signal?.throwIfAborted();
    const budget = boundedBudget(foregroundBudgetMs, maxForegroundBudgetMs);

    if (!budget) return { status: "refreshing" };

    const { promise, resolve, reject } = Promise.withResolvers<ModuleRefreshWait<T>>();
    const abort = () => reject(signal?.reason);
    const timer = setTimeout(() => resolve({ status: "refreshing" }), budget);

    signal?.addEventListener("abort", abort, { once: true });
    void flight.then((value) => resolve({ status: "completed", value }), reject);

    try {
      const result = await promise;

      signal?.throwIfAborted();

      return result;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  async refresh(
    key: string,
    load: ModuleRefreshLoader<T>,
    options: ModuleRefreshRequestOptions = {},
  ): Promise<ModuleRefreshWait<T> | { readonly status: "fresh" }> {
    options.signal?.throwIfAborted();

    if (options.fresh && !options.refresh) return { status: "fresh" };

    return this.wait(this.start(key, load), options);
  }

  isRefreshing(key: string): boolean {
    return this.#flights.has(key);
  }

  cancel(key: string): void {
    const flight = this.#flights.get(key);

    if (flight) this.#stop(key, flight, new DOMException("The module list refresh was canceled.", "AbortError"));
  }

  dispose(): Promise<void> {
    if (this.#disposed) return this.#disposed;
    this.#disposed = Promise.allSettled(this.#running).then(() => undefined);

    for (const key of this.#flights.keys()) this.cancel(key);

    return this.#disposed;
  }

  #stop(key: string, flight: Flight<T>, reason: DOMException): void {
    if (this.#flights.get(key) !== flight) return;
    this.#flights.delete(key);
    flight.stop(reason);
  }
}
