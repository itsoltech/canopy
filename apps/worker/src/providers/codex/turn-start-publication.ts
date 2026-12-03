const TURN_START_TIMEOUT_MS = 10_000;

/** Codex requests can arrive while the notification consumer is still recording the turn start. */
export class TurnStartPublication {
  readonly #settled = new Map<string, string | undefined>();
  readonly #waiting = new Map<string, PromiseWithResolvers<string | undefined>>();
  #closed = false;

  wait(nativeTurnId: string): string | Promise<string | undefined> | undefined {
    if (this.#closed || !nativeTurnId) return;

    if (this.#settled.has(nativeTurnId)) return this.#settled.get(nativeTurnId);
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
    this.#settled.set(nativeTurnId, turnId);
    this.#waiting.get(nativeTurnId)?.resolve(turnId);
  }

  unavailable(nativeTurnId: string) {
    if (this.#settled.has(nativeTurnId)) return;
    this.#settled.set(nativeTurnId, undefined);
    this.#waiting.get(nativeTurnId)?.resolve(undefined);
  }

  cancelPending() {
    for (const wait of this.#waiting.values()) wait.resolve(undefined);
  }

  close() {
    this.#closed = true;
    this.#settled.clear();
    this.cancelPending();
  }
}
