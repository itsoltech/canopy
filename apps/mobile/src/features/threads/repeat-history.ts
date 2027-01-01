import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import {
  addOccurrence,
  entries,
  localDay,
  repeatDate,
  type RepeatObservation,
} from "@canopy/client-state/discovery/repeat-history";
import { toast } from "../../ui/toast-store";
import { eraseHistory, withAnswerStorage } from "./answer-storage";

export function clearRepeatHistory(scope: string) {
  return eraseHistory(scope).catch(() => {
    toast("Could not clear repeat history on this device.", {
      label: "Retry",
      run: () => eraseHistory(scope),
      failure: "Could not clear repeat history. Try again.",
    });
  });
}

export function pruneRepeatHistory(scope: string, today: number) {
  return withAnswerStorage(scope, "history", async (raw, write) => {
    if (!raw) return;
    const kept = entries(raw, today);
    const next = kept.length ? JSON.stringify(kept) : null;

    if (raw !== next) await write(next);
  }).catch(() => undefined);
}

async function fingerprint({ scope, projectId }: RepeatObservation, key: string, value: string) {
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([scope, projectId, key, value]));

  return hash.slice(0, 32);
}

export function observeRepeat(observation: RepeatObservation, signal: AbortSignal) {
  return withAnswerStorage(observation.scope, "history", async (raw, write) => {
    const date = repeatDate(observation);

    if (signal.aborted || !date) return;

    const [task, thread] = await Promise.all([
      fingerprint(observation, "task", observation.topic),
      fingerprint(observation, "thread", observation.threadId),
    ]);

    if (signal.aborted || localDay(Date.now()) !== date.today) return;
    const { pattern, next } = addOccurrence(raw, { task, thread, day: date.day }, date.today);

    if (raw !== next) await write(next);

    return pattern;
  }).catch(() => undefined);
}
