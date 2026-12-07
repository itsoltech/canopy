import { AsyncLocalStorage } from "node:async_hooks";
import { Code, ConnectError } from "@connectrpc/connect";
import { GitHubSearchBudget } from "./search-budget.ts";
import type { RunGitHub } from "./access.ts";

import type { GitHubRuntime } from "./ports.ts";

export type AdmissionGateway = GitHubRuntime | RunGitHub;

export type GitHubPriority = "mutation" | "interactive" | "listFirstPage" | "continuation" | "background";

export class GitHubBusy extends ConnectError {
  constructor() {
    super("GitHub is busy. Retry in a moment.", Code.Unavailable);
  }
}

interface Waiter {
  priority: GitHubPriority;
  run: RunGitHub;
  lease: string;
  granted: PromiseWithResolvers<void>;
  signal: AbortSignal;
}

interface UserQueue {
  waiters: Waiter[];
  foreground: number;
}

const gateways = new WeakMap<AdmissionGateway, GitHubAdmission>();
const low = (w: Waiter) => w.priority === "background" || w.priority === "continuation";

function next(queue: UserQueue) {
  const waiters = queue.waiters;

  return (
    (queue.foreground >= 8 ? waiters.find(low) : undefined) ??
    waiters.find((w) => w.priority === "mutation") ??
    waiters.find((w) => w.priority === "interactive") ??
    waiters.find((w) => w.priority === "listFirstPage") ??
    waiters[0]
  );
}

/** SQL enforces the physical limits even across processes. Map insertion order rotates users on each grant. */
export class GitHubAdmission {
  readonly searchBudget = new GitHubSearchBudget();
  #queues = new Map<string, UserQueue>();
  #active = new Set<string>();
  #count = 0;
  #draining = false;
  #again = false;
  #timer?: ReturnType<typeof setTimeout>;
  #recovery = 100;

  static for(gateway: AdmissionGateway) {
    const existing = gateways.get(gateway);

    if (existing) return existing;
    const admission = new GitHubAdmission();
    gateways.set(gateway, admission);

    return admission;
  }

  async use<T>(
    run: RunGitHub,
    user: string,
    priority: GitHubPriority,
    signal: AbortSignal,
    perform: (lease: string) => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted();
    const queue = this.#queues.get(user) ?? { waiters: [], foreground: 0 };

    // Keep a per-identity slot and two gateway slots available to mutations during read saturation.
    const mutation = priority === "mutation";

    if (queue.waiters.length >= (mutation ? 64 : 63) || this.#count >= (mutation ? 256 : 254)) throw new GitHubBusy();

    const waiter = {
      priority,
      run: AsyncLocalStorage.bind(run),
      lease: Bun.randomUUIDv7(),
      granted: Promise.withResolvers<void>(),
      signal,
    };

    const cancel = () => {
      this.#remove(user, queue, waiter);
      waiter.granted.reject(signal.reason);
    };

    this.#count++;
    queue.waiters.push(waiter);
    this.#queues.set(user, queue);
    signal.addEventListener("abort", cancel, { once: true });
    this.#wake();

    try {
      await waiter.granted.promise;
    } finally {
      signal.removeEventListener("abort", cancel);
    }

    try {
      signal.throwIfAborted();

      return await perform(waiter.lease);
    } finally {
      try {
        await run((s) => s.apiRelease(waiter.lease));
      } finally {
        this.#active.delete(user);
        this.#recovery = 100;
        this.#wake();
      }
    }
  }

  #remove(user: string, queue: UserQueue, waiter: Waiter) {
    const index = queue.waiters.indexOf(waiter);

    if (index < 0) return;
    queue.waiters.splice(index, 1);
    this.#count--;

    if (!queue.waiters.length) this.#queues.delete(user);

    if (!this.#count) clearTimeout(this.#timer);
  }

  #wake() {
    if (this.#draining) {
      this.#again = true;

      return;
    }

    this.#draining = true;
    clearTimeout(this.#timer);
    void this.#drain();
  }

  async #drain() {
    try {
      do {
        this.#again = false;

        for (const [user, queue] of this.#queues) {
          if (this.#active.size >= 2) break;

          if (this.#active.has(user)) continue;
          const waiter = next(queue);

          if (!waiter) continue;

          try {
            if (!(await waiter.run((s) => s.apiClaim(user, waiter.lease)))) continue;

            if (waiter.signal.aborted) {
              await waiter.run((s) => s.apiRelease(waiter.lease));
              continue;
            }

            this.#active.add(user);
            this.#remove(user, queue, waiter);
            queue.foreground = low(waiter) ? 0 : queue.foreground + 1;

            if (queue.waiters.length) {
              this.#queues.delete(user);
              this.#queues.set(user, queue);
            }

            waiter.granted.resolve();
          } catch (error) {
            this.#remove(user, queue, waiter);
            waiter.granted.reject(error);
          }
        }
      } while (this.#again);
    } finally {
      this.#draining = false;

      if (this.#active.size < 2 && [...this.#queues.keys()].some((user) => !this.#active.has(user))) {
        this.#timer = setTimeout(() => this.#wake(), this.#recovery);
        this.#timer.unref();
        this.#recovery = Math.min(1_000, this.#recovery * 2);
      }
    }
  }
}
