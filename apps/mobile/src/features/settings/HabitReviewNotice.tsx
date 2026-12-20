import { useEffect, useEffectEvent, useRef } from "react";
import { usePathname } from "expo-router";
import { useOverviewEvents, useOverviewStream } from "../../state/overview-bus";
import { useSession } from "../../state/session";
import { toast } from "../../ui/Toast";
import { useDevicePreferences } from "./device-preferences";
import { MEMORY_HABITS, reviewableNotes, useMemoryHabits } from "./memory-habits";
import { useOpenSettingsSection } from "./navigation";

type Baseline = { ids?: Set<string>; changed: boolean };

/** Each overview subscription starts with a quiet read of the currently reviewable suggestions. */
export function HabitReviewNotice() {
  const openSettingsSection = useOpenSettingsSection();
  const { active, online, queries } = useSession();
  const { connection } = useOverviewStream();
  const { loaded, values } = useDevicePreferences();
  const pathname = usePathname();
  const live = active && online && connection === "live";
  const wantsNotice = loaded && values.inAppNotifications === "on";
  const { data, error, loading, stale } = useMemoryHabits(wantsNotice);
  const baseline = useRef<Baseline>({ changed: false });
  const sawSnapshot = useRef(false);
  const dismiss = useRef<(() => void) | undefined>(undefined);
  const canNotify = live && wantsNotice && pathname !== "/settings/memory";

  useOverviewEvents(({ change }) => {
    if (change.case === "mobileSnapshot") {
      baseline.current = { changed: false };
      const snapshot = queries.snapshot(MEMORY_HABITS);

      // Avoid double-firing GetMemoryHabits right beside the initial mount read.
      if (sawSnapshot.current || (snapshot.loaded && !snapshot.loading)) queries.invalidate(MEMORY_HABITS);
      sawSnapshot.current = true;
    } else if (change.case === "memoryHabitsChanged" && change.value) {
      baseline.current.changed = true;
      queries.invalidate(MEMORY_HABITS);
    }
  });

  const notify = useEffectEvent((count: number) => {
    if (!canNotify) return;
    dismiss.current?.();
    dismiss.current = toast(count === 1 ? "New memory suggestion" : "New memory suggestions", {
      label: "Review suggestions",
      run: () => openSettingsSection("memory", { topic: "habits" }),
      failure: "Could not open Memory. Open it from Settings.",
    });
  });

  useEffect(() => {
    if (!live || error) {
      baseline.current = { changed: false };

      return;
    }

    if (data === undefined || loading || stale) return;
    const prior = baseline.current;
    const ids = new Set(data?.suggestions.map(({ id, suspended }) => `habit:${id}:${suspended}`));

    for (const { id } of reviewableNotes(data)) ids.add(`note:${id}`);

    baseline.current = { ids, changed: false };

    const previous = prior.ids;

    if (!prior.changed || !previous) return;
    const added = [...ids].filter((id) => !previous.has(id)).length;

    if (added) notify(added);
  }, [data, error, live, loading, stale]);

  useEffect(() => {
    if (!canNotify || (!data?.suggestions.length && !reviewableNotes(data).length)) dismiss.current?.();
  }, [canNotify, data]);

  useEffect(() => () => dismiss.current?.(), []);

  return null;
}
