import type { BoundTurn } from "./thread-types.ts";

const TURN_START_TIMEOUT_MS = 10_000;
export const UNCONFIRMED_TURN = "Canopy could not confirm the current turn. Try again in an active turn.";

/** Codex requests can arrive while the notification consumer is still recording the turn start. */
export class TurnStartPublication {
  /** Suppressed native wake-ups have no binding on which to mark the start unavailable. */
  readonly #suppressed = new Set<string>();
  readonly #waiting = new Map<string, PromiseWithResolvers<string | undefined>>();
  #closed = false;

  constructor(private readonly turn: (id: string) => Partial<BoundTurn> | undefined) {}

  wait(nativeTurnId: string): string | Promise<string | undefined> | undefined {
    if (this.#closed || !nativeTurnId) return;
    const published = this.turn(nativeTurnId)?.publishedTurnId;

    if (published !== undefined) return published ?? undefined;

    if (this.#suppressed.has(nativeTurnId)) return;
    const pending = this.#waiting.get(nativeTurnId);

    if (pending) return pending.promise;
    const wait = Promise.withResolvers<string | undefined>();
    const timeout = setTimeout(() => wait.resolve(undefined), TURN_START_TIMEOUT_MS).unref();

    const promise = wait.promise.finally(() => {
      clearTimeout(timeout);
      this.#waiting.delete(nativeTurnId);
    });

    this.#waiting.set(nativeTurnId, { ...wait, promise });

    return promise;
  }

  published(nativeTurnId: string, turnId: string) {
    const turn = this.turn(nativeTurnId);

    if (turn) turn.publishedTurnId = turnId;
    this.#waiting.get(nativeTurnId)?.resolve(turnId);
  }

  unavailable(nativeTurnId: string) {
    const turn = this.turn(nativeTurnId);

    if (turn?.publishedTurnId !== undefined) return;

    if (turn) turn.publishedTurnId = null;
    else this.#suppressed.add(nativeTurnId);
    this.#waiting.get(nativeTurnId)?.resolve(undefined);
  }

  cancelPending() {
    for (const wait of this.#waiting.values()) wait.resolve(undefined);
  }

  close() {
    this.#closed = true;
    this.#suppressed.clear();
    this.cancelPending();
  }
}
