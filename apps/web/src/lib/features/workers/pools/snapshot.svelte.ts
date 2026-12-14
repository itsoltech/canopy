import type { ui } from "@canopy/contracts";
import { listPools } from "./pools.ts";

/** Visible settings refresh periodically. A request dialog polls only while it waits for its own worker. */
export function poolSnapshot(enabled: () => boolean, interval = 0) {
  let snapshot = $state.raw<ui.WorkerPoolsSnapshot>();
  let error = $state("");
  let refresh = $state(0);

  $effect(() => {
    if (!enabled()) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    void refresh;

    async function read() {
      try {
        const next = await listPools(signal);

        if (signal.aborted) return;
        snapshot = next;
        error = "";
      } catch (cause) {
        if (signal.aborted) return;
        error = cause instanceof Error ? cause.message : "Could not reach the gateway.";
      }

      if (interval) timer = setTimeout(() => void read(), interval);
    }

    void read();

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  });

  return {
    get value() {
      return snapshot;
    },
    get error() {
      return error;
    },
    reload(next?: ui.WorkerPoolsSnapshot) {
      if (next) snapshot = next;
      error = "";
      refresh++;
    },
  };
}
