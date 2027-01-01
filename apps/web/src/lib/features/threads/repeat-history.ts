import {
  addOccurrence,
  entries,
  repeatDate,
  type RepeatObservation,
} from "@canopy/client-state/discovery/repeat-history";

export { localDay, type RepeatObservation, type RepeatPattern } from "@canopy/client-state/discovery/repeat-history";

const key = (scope: string) => `canopy:repeat-history:v1:${scope}`;
const pending = new Set<{ scope: string }>();

export function clearRepeatHistory(scope: string) {
  if (!scope) return false;

  for (const write of pending) if (write.scope === scope) pending.delete(write);

  try {
    localStorage.removeItem(key(scope));

    return true;
  } catch {
    return false;
  }
}

/** Drop old records when opening a timeline, even if its own reply has no pattern. */
export function pruneRepeatHistory(scope: string, today: number) {
  try {
    const raw = localStorage.getItem(key(scope));

    if (!raw) return;
    const kept = entries(raw, today);
    const next = JSON.stringify(kept);

    if (!kept.length) clearRepeatHistory(scope);
    else if (next !== raw) localStorage.setItem(key(scope), next);
  } catch {
    // History is optional and never leaves the device.
  }
}

async function fingerprint(scope: string, project: string, field: string, value: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([scope, project, field, value]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

  return Array.from(hash.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function observeRepeat(observation: RepeatObservation, signal: AbortSignal) {
  const { scope, projectId, threadId, topic } = observation;
  const date = repeatDate(observation);

  if (!date || signal.aborted) return;
  // Clearing history must also cancel writes that are still generating fingerprints.
  const write = { scope };
  pending.add(write);

  try {
    const [task, thread] = await Promise.all([
      fingerprint(scope, projectId, "task", topic),
      fingerprint(scope, projectId, "thread", threadId),
    ]);

    if (signal.aborted || !pending.has(write)) return;
    const raw = localStorage.getItem(key(scope));
    const { next, pattern } = addOccurrence(raw, { task, thread, day: date.day }, date.today);

    if (raw !== next) localStorage.setItem(key(scope), next);

    return pattern;
  } catch {
    // No pattern if the browser blocks storage or cannot generate private fingerprints.
    return;
  } finally {
    pending.delete(write);
  }
}
