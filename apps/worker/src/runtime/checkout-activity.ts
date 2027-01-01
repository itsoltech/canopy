import { Journal } from "../journal/index.ts";
import type { HostState } from "./host-state.ts";

/** Call under the checkout reservation, immediately before changing or removing files. */
export function checkoutInUse(state: HostState, ids: ReadonlySet<string>): boolean {
  if (state.admitting || [...ids].some((id) => state.unloadingThreads.has(id))) return true;

  // A late journal entry can outlive unload. Without a binding we cannot exclude this checkout.
  const mayUse = (id: string) => ids.has(id) || !state.cwds.has(id);

  const turnUses = (id: string, turnId: string) => {
    if (state.cwds.has(id)) return ids.has(id);

    // Only hidden bot turns register a running provider without a workspace or runtime instance.
    const botTurn =
      state.threadProviders.has(id) && !state.threadInstances.has(id) && state.running.has(`${id}/${turnId}`);

    return !botTurn;
  };

  for (const key of state.running) {
    const [id = "", turnId = ""] = key.split("/");

    if (turnUses(id, turnId)) return true;
  }

  for (const { request } of state.interactions.values()) if (mayUse(request.threadId)) return true;

  const owners = state.options.runtime.runSync(Journal.use((journal) => journal.openWorkOwners()));

  return owners.some(({ threadId, turnId }) => (turnId === null ? mayUse(threadId) : turnUses(threadId, turnId)));
}
