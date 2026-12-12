import { createContext, useCallback, useContext, useMemo, useRef, useSyncExternalStore } from "react";
import type { ui } from "@canopy/contracts";
import { retain, sameItems } from "@canopy/domain/same-items";
import { useVisibility } from "../ui/viewport";
import { OverviewThreads } from "./overview-thread-store";

export { OverviewThreads };

const noopSubscribe = () => () => {};

export const OverviewThreadsContext = createContext<OverviewThreads | null>(null);

export function useOverviewThreadStore() {
  const store = useContext(OverviewThreadsContext);

  if (!store) throw new Error("Missing OverviewProvider");

  return store;
}

export function useOverviewThreads() {
  const store = useOverviewThreadStore();

  return useSyncExternalStore(store.subscribe, store.snapshot);
}

/** Pauses thread-list re-renders while the screen is covered in the native stack, catching up on focus. */
export function useVisibleOverviewThreads() {
  const store = useOverviewThreadStore();
  const visible = useVisibility();
  const cached = useRef(store.snapshot());

  const subscribe = visible ? store.subscribe : noopSubscribe;

  const getSnapshot = useCallback(() => {
    if (visible) cached.current = store.snapshot();

    return cached.current;
  }, [store, visible]);

  return useSyncExternalStore(subscribe, getSnapshot);
}

export function useOverviewThread(id: string | undefined) {
  const store = useOverviewThreadStore();

  return useSyncExternalStore(store.subscribe, () => store.thread(id));
}

/** The composer observes its own subagents, including the arrival of the first one. */
export function useOverviewSubagents(parentId: string) {
  const store = useOverviewThreadStore();

  const snapshot = useMemo(() => {
    const keep = retain<ui.Thread[]>(sameItems);
    let source: ui.Thread[] | undefined;
    let children: ui.Thread[] = [];

    return () => {
      const rows = store.snapshot();

      if (source !== rows) {
        source = rows;
        children = keep(rows.filter((thread) => thread.spawnedByAgent && thread.parentThreadId === parentId));
      }

      return children;
    };
  }, [store, parentId]);

  return useSyncExternalStore(store.subscribe, snapshot);
}
