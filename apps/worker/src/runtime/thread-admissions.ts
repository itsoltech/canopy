import { CommandError } from "./host-types.ts";

/** Archive and rewind invalidate queued work immediately and drain preparation before releasing a session. */
export class ThreadAdmissions {
  readonly #stopVoice = new Map<string, () => void>();
  readonly #tails = new Map<string, Promise<void>>();
  readonly #generations = new Map<string, () => boolean>();

  current(threadId: string): () => boolean {
    const known = this.#generations.get(threadId);

    if (known) return known;
    // Reopening allocates a different guard. Old callers stay fenced without retaining a counter per release.
    const current = (): boolean => this.#generations.get(threadId) === current;
    this.#generations.set(threadId, current);

    return current;
  }

  start<A>(threadId: string, run: (current: () => boolean) => Promise<A>, stopVoice?: () => void): Promise<A> {
    this.#stopVoice.get(threadId)?.();

    return this.enqueue(threadId, run, stopVoice);
  }

  // Voice holds admission while Codex can autonomously delegate. Inputs that need a native turn
  // wait for the caller to hang up. Lifecycle operations can still stop the call immediately.
  async enqueue<A>(threadId: string, run: (current: () => boolean) => Promise<A>, stopVoice?: () => void): Promise<A> {
    if (stopVoice) this.#stopVoice.set(threadId, stopVoice);
    const current = this.current(threadId);
    const previous = this.#tails.get(threadId) ?? Promise.resolve();
    const next = previous.then(() => run(current));

    const settled = next.then(
      () => {},
      () => {},
    );

    this.#tails.set(threadId, settled);

    try {
      return await next;
    } finally {
      if (stopVoice && this.#stopVoice.get(threadId) === stopVoice) this.#stopVoice.delete(threadId);

      if (this.#tails.get(threadId) === settled) this.#tails.delete(threadId);
    }
  }

  invalidate(threadId: string): void {
    this.#stopVoice.get(threadId)?.();
    this.#generations.delete(threadId);
  }

  async drain(threadId: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      await Promise.race([
        this.#tails.get(threadId),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new CommandError("REWIND_BUSY", "The agent is still stopping. Try editing again.", true)),
            15_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
