import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { useDevicePreferences } from "../settings/device-preferences";
import type { useSidebarThreads } from "./useSidebarThreads";
import type { SidebarListEntry } from "./sidebar-drag";

/** Reveal matches during search without changing the saved disclosure state. */
export function useThreadSection(query: string, key: "automaticThreadsExpanded" | "snoozedThreadsExpanded") {
  const { view, setView } = useDevicePreferences();
  const [searchOpen, setSearchOpen] = useState(true);
  const searching = Boolean(query.trim());
  const expanded = searching ? searchOpen : view[key];

  if (!searching && !searchOpen) setSearchOpen(true);

  const toggle = useCallback(() => {
    if (searching) setSearchOpen((value) => !value);
    else setView({ [key]: !expanded });
  }, [searching, setView, key, expanded]);

  return useMemo(() => ({ expanded, searching, toggle }), [expanded, searching, toggle]);
}

export function useSnoozedThreads({ filtered, query }: ReturnType<typeof useSidebarThreads>) {
  const section = useThreadSection(query, "snoozedThreadsExpanded");
  const { snoozed } = filtered;

  return useMemo(() => {
    const count = snoozed.length;
    const entries: SidebarListEntry[] = count ? [{ key: "snoozed-heading", section: "snoozed-heading" }] : [];

    if (section.expanded)
      for (const thread of snoozed) entries.push({ key: `snoozed-${thread.id}`, thread, section: "snoozed" });

    return { ...section, entries, count };
  }, [snoozed, section]);
}

type ExpandedSections = Record<"working" | "automatic" | "snoozed", boolean>;

/** Compare with the last committed list, including when React abandons a render. */
class SectionHistory {
  constructor(private previous: ExpandedSections) {}

  changes(next: ExpandedSections) {
    return {
      working: this.previous.working !== next.working,
      automatic: this.previous.automatic !== next.automatic,
      snoozed: this.previous.snoozed !== next.snoozed,
    };
  }

  commit(next: ExpandedSections) {
    this.previous = next;
  }
}

export function useSectionChanges(working: boolean, automatic: boolean, snoozed: boolean) {
  const open = useMemo(() => ({ working, automatic, snoozed }), [working, automatic, snoozed]);
  const [history] = useState(() => new SectionHistory(open));
  const changed = history.changes(open);
  useLayoutEffect(() => history.commit(open), [history, open]);

  return changed;
}
