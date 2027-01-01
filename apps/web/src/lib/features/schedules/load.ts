import { loadJson } from "#lib/shared/load-json.ts";

export async function loadScheduledTasks({ fetch }: { fetch: typeof globalThis.fetch }) {
  return { schedules: await loadJson(fetch, "/api/schedules?includeFinished=true") };
}
