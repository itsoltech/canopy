import type { QueryCache } from "@canopy/domain/shared-query";

export const historyKey = "Autoresearch";
export const historyPageKey = (key: string) => key === historyKey || key.startsWith(historyKey + "/");
export const runKey = (id: string) => historyKey + ":" + id.toLowerCase() + "/";

// Each mounted detail or clone has its own cursor. Changes apply to all of them.
export function invalidateRun(queries: QueryCache, id: string) {
  const prefix = runKey(id);
  queries.invalidate((key) => key.startsWith(prefix));
}

// Fence pending history and detail requests. A late page must not restore a deleted selection.
export function forgetRun(queries: QueryCache, id: string, leaving: boolean) {
  const prefix = runKey(id);
  queries.forget(historyPageKey);
  queries.forget((key) => key.startsWith(prefix), !leaving);
}
