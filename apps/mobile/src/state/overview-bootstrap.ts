import type { ui } from "@canopy/contracts";

export function changesOverview(change: ui.OverviewUpdate["change"]) {
  switch (change.case) {
    case "computer":
    case "computerRemoved":
    case "computerSnapshot":
    case "project":
    case "thread":
    case "worker":
    case "workerRemoved":
      return true;
    case "linkedReadCompleted":
      return change.value === "GetOverview" || change.value === "ListThreads";
    default:
      return false;
  }
}

/** Handoff to a reader that mounts after the migration gate. Retain at most one still-current snapshot. */
export class OverviewBootstrap {
  #snapshot: ui.MobileOverviewSnapshot | undefined;
  #epoch = 0;
  feeds: ui.OverviewUpdate | undefined;
  seen = false;

  #reset() {
    this.#snapshot = undefined;
    this.feeds = undefined;
    this.seen = false;
  }

  opening(signal: AbortSignal) {
    const epoch = ++this.#epoch;
    this.#reset();

    const reset = () => {
      if (epoch === this.#epoch) this.#reset();
    };

    signal.addEventListener("abort", reset, { once: true });

    return () => {
      signal.removeEventListener("abort", reset);
      reset();
    };
  }

  observe(update: ui.OverviewUpdate) {
    const { change } = update;

    if (change.case === "feeds") this.feeds = update;

    if (change.case === "mobileSnapshot") {
      this.#snapshot = change.value;
      this.seen = true;
    } else if (changesOverview(change)) this.#snapshot = undefined;
  }

  take() {
    const snapshot = this.#snapshot;
    this.#snapshot = undefined;

    return snapshot;
  }
}
