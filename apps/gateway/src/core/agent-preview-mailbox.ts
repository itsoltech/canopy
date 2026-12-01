import type { AgentPreviewEvent } from "@canopy/contracts";

/** One newest frame and metadata, plus an intervening target change a slow consumer still needs to see. */
export class AgentPreviewMailbox {
  #pending: AgentPreviewEvent[] = [];
  #frameTarget = "";
  #wake: (() => void) | undefined;
  #closed = false;
  #cause: Error | undefined;

  push(event: AgentPreviewEvent): bigint | undefined {
    if (this.#closed) return;
    let discarded: bigint | undefined;

    if (event.state === "frame") {
      this.#pending = this.#pending.filter((pending) => pending.state !== "frame");
      this.#frameTarget = event.targetId;
    } else if (event.state === "ready") {
      const metadata = this.#pending.filter((pending) => pending.state === "ready");
      const latest = metadata.at(-1);
      // Preserve a target change through A → B → A even when no new frame arrives between updates.
      const intervening = latest?.targetId === event.targetId ? metadata.at(-2) : latest;

      this.#pending = this.#pending.filter((pending) => {
        if (pending.state !== "frame") return pending === intervening;

        if (this.#frameTarget ? this.#frameTarget !== event.targetId : pending.agentObservation) {
          discarded = pending.frameId;

          return false;
        }

        // A browser can announce its first tab after sending the static page's only frame.
        this.#frameTarget = event.targetId;

        return true;
      });
    } else if (event.state === "closed" || event.state === "error") this.#pending.length = 0;
    else this.#pending = this.#pending.filter((pending) => pending.state === "frame");

    this.#pending.push(event);
    this.#notify();

    return discarded;
  }

  async next(): Promise<AgentPreviewEvent | undefined> {
    for (;;) {
      if (this.#closed) {
        if (this.#cause) throw this.#cause;

        return;
      }

      const value = this.#pending.shift();

      if (value) return value;

      await new Promise<void>((resolve) => (this.#wake = resolve));
    }
  }

  close(cause?: Error): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cause = cause;
    this.#pending.length = 0;
    this.#notify();
  }

  #notify(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }
}
