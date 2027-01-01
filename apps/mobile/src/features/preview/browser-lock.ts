import { useSyncExternalStore } from "react";
import type { QueryCache } from "@canopy/domain/shared-query";
import { useSession } from "../../state/session";

// A local hint, never a proof of control. The worker enforces the lock across devices.
const locks = new WeakMap<QueryCache, Set<string>>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export function markBrowserControl(queries: QueryCache, threadId: string, held: boolean) {
  const local = locks.get(queries) ?? new Set<string>();

  if (held) local.add(threadId);
  else local.delete(threadId);
  locks.set(queries, local);

  for (const listener of listeners) listener();
}

export function useBrowserPaused(threadId: string) {
  const { queries } = useSession();

  return useSyncExternalStore(subscribe, () => locks.get(queries)?.has(threadId) ?? false);
}
