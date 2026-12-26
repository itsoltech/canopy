import { SvelteMap } from "svelte/reactivity";
import { rejection, type ResearchApi } from "./api.ts";

type Restore = { busy: true } | { path: string } | { error: string };

// A restore creates a new directory. Keep its result when the inspector changes rounds.
export function savedFiles(api: ResearchApi, id: string) {
  const results = new SvelteMap<number, Restore>();

  async function restore(index: number) {
    const current = results.get(index);

    if (current && !("error" in current)) return;
    results.set(index, { busy: true });

    try {
      const path = await api.plans.restore(id, index);
      results.set(index, { path });
    } catch (cause) {
      results.set(index, {
        error:
          (cause instanceof Error && rejection(cause)) ||
          "Could not confirm the restore. Check the primary workspace before trying again.",
      });
    }
  }

  return { id, results, restore };
}

export type RunFiles = ReturnType<typeof savedFiles>;
