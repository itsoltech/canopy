import { whenIdle } from "@canopy/updater";

/** Once cancellation starts, the selected release can only proceed if saving the cancellation fails. */
export class GatewayUpdateWait {
  readonly #abort = new AbortController();
  #decision: Promise<boolean> | undefined;
  #finishedWaiting = false;

  constructor(readonly runId: string) {}

  get cancellable() {
    return !this.#decision && !this.#finishedWaiting;
  }

  async cancel(persist: () => Promise<void>) {
    const decision = Promise.withResolvers<boolean>();
    this.#decision = decision.promise;

    try {
      await persist();
      this.#abort.abort();
      decision.resolve(true);
    } catch (cause) {
      this.#decision = undefined;
      decision.resolve(false);
      throw cause;
    }
  }

  async run(options: Parameters<typeof whenIdle>[0], stopping: AbortSignal) {
    try {
      await whenIdle({
        ...options,
        signal: AbortSignal.any([stopping, this.#abort.signal]),
        drain: (value) => {
          if (!this.#decision) options.drain(value);
        },
        apply: async () => {
          if (this.#decision && (await this.#decision)) return;
          this.#finishedWaiting = true;
          await options.apply();
        },
      });
    } catch (cause) {
      if (this.#decision && (await this.#decision)) return;
      this.#finishedWaiting = true;
      options.drain(false);
      throw cause;
    }
  }
}
