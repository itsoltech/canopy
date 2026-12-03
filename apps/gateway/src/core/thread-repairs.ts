import { detachDatabaseScope } from "../database-runner.ts";
import { coreLog } from "./core-broadcast.ts";
import { coreState, describeError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { emptyRepairPlan, mergeRepairPlan, repairThread, type ThreadRepairPlan } from "./thread-repair.ts";

/** Delays before each repair attempt; afterwards the periodic sweep remains the safety net. */
export const THREAD_REPAIR_DELAYS_MS: readonly number[] = [100, 500, 2_000, 5_000, 15_000];

/** What a repair pass runs and where the scheduler reports (the core, or a test's fakes). */
export interface ThreadRepairsHost {
  repair(threadId: string, plan: ThreadRepairPlan): Promise<void>;
  log(message: string): void;
}

interface Entry {
  plan: ThreadRepairPlan;
  attempt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  running: boolean;
  /** Scheduled again while a pass ran: run once more with the new plan. */
  again: boolean;
}

/**
 * Targeted sweeps of threads whose post-ingest effects failed after their events were committed and acknowledged
 * (docs/durability.md, "Skutki po zapisie zdarzeń"). One entry per thread coalesces later failures; a failed pass
 * retries with a bounded backoff. stop() cancels timers and waits for a running pass before the runtime closes.
 */
export class ThreadRepairs {
  readonly #entries = new Map<string, Entry>();
  readonly #running = new Set<Promise<void>>();
  #closed = false;

  constructor(
    readonly host: ThreadRepairsHost,
    readonly delays: readonly number[] = THREAD_REPAIR_DELAYS_MS,
  ) {}

  /** Threads with a scheduled or running repair. */
  get pending(): number {
    return this.#entries.size;
  }

  schedule(threadId: string, plan: ThreadRepairPlan): void {
    if (this.#closed || this.delays.length === 0) return;
    const entry = this.#entries.get(threadId);

    if (!entry) {
      const created: Entry = { plan, attempt: 0, timer: undefined, running: false, again: false };
      this.#entries.set(threadId, created);
      this.#arm(threadId, created);

      return;
    }

    mergeRepairPlan(entry.plan, plan);

    if (entry.running) entry.again = true;
  }

  async stop(): Promise<void> {
    this.#closed = true;

    for (const entry of this.#entries.values()) clearTimeout(entry.timer);
    this.#entries.clear();
    await Promise.all(this.#running);
  }

  #arm(threadId: string, entry: Entry): void {
    const delay = this.delays[Math.min(entry.attempt, this.delays.length - 1)] ?? 0;
    entry.timer = setTimeout(() => this.#fire(threadId, entry), delay);
  }

  #fire(threadId: string, entry: Entry): void {
    if (this.#closed || this.#entries.get(threadId) !== entry) return;
    entry.timer = undefined;
    entry.running = true;
    entry.again = false;
    const plan = entry.plan;
    entry.plan = emptyRepairPlan();

    const pass = detachDatabaseScope(() => this.host.repair(threadId, plan))
      .then(() => undefined)
      .catch((cause: unknown) => describeError(cause))
      .then((failure) => this.#settled(threadId, entry, plan, failure));

    this.#running.add(pass);
    void pass.finally(() => this.#running.delete(pass));
  }

  /** `failure` describes why the pass failed; undefined after a complete repair. */
  #settled(threadId: string, entry: Entry, plan: ThreadRepairPlan, failure: string | undefined): void {
    entry.running = false;

    if (this.#closed || this.#entries.get(threadId) !== entry) return;

    if (failure === undefined) {
      this.host.log(`thread ${threadId} repaired after failed post-ingest effects`);

      if (!entry.again) {
        this.#entries.delete(threadId);

        return;
      }

      entry.attempt = 0;
      this.#arm(threadId, entry);

      return;
    }

    mergeRepairPlan(entry.plan, plan);
    // Work scheduled during this pass gets its own attempts; only a plan that failed alone runs out of them.
    entry.attempt = entry.again ? 0 : entry.attempt + 1;
    entry.again = false;

    if (entry.attempt >= this.delays.length) {
      this.#entries.delete(threadId);
      this.host.log(
        `thread ${threadId} repair gave up after ${entry.attempt} attempt(s), left to the periodic sweep: ${failure}`,
      );

      return;
    }

    this.host.log(`thread ${threadId} repair failed, retrying (attempt ${entry.attempt + 1}): ${failure}`);
    this.#arm(threadId, entry);
  }
}

/** The core's repair scheduler, created on first use. */
export function threadRepairs(core: GatewayCore): ThreadRepairs {
  const state = core[coreState];

  return (state.threadRepairs ??= new ThreadRepairs(
    { repair: (threadId, plan) => repairThread(core, threadId, plan), log: (message) => coreLog(core, message) },
    state.options.threadRepairDelaysMs,
  ));
}
