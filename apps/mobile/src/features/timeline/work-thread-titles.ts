import { useMemo, useSyncExternalStore } from "react";
import { ItemStatus, type ui } from "@canopy/contracts";
import { busWorkLabel } from "@canopy/domain/tools";
import { retain, sameItems } from "@canopy/domain/same-items";
import { idleThreads, useTimelineDirectory } from "./directory";

/** Only active bus calls can name a thread in a fold or tool group's current work hint. */
export function useWorkThreadTitles(entries: readonly ui.TimelineItem[]) {
  const { thread, subscribeThreads } = useTimelineDirectory();

  const ids = useMemo(() => {
    const subjects = new Set<string>();

    for (const { item } of entries) {
      if (item?.status !== ItemStatus.IN_PROGRESS || item.content.case !== "agentBusCall") continue;
      const call = item.content.value;
      busWorkLabel(call.toolName, call.argumentsJson, (id) => {
        subjects.add(id);

        return undefined;
      });
    }

    return [...subjects];
  }, [entries]);

  const snapshot = useMemo(() => {
    const keep = retain<string[]>(sameItems);

    return () => keep(ids.map((id) => thread(id)?.title ?? ""));
  }, [ids, thread]);

  const titles = useSyncExternalStore((ids.length && subscribeThreads) || idleThreads, snapshot);

  return useMemo(() => (id: string) => titles[ids.indexOf(id)], [ids, titles]);
}
