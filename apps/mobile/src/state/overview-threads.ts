import { createContext, useCallback, useContext, useMemo, useRef, useSyncExternalStore } from "react";
import type { ui } from "@canopy/contracts";
import { retain, sameItems } from "@canopy/domain/same-items";
import { useVisibility } from "../ui/viewport";

const noopSubscribe = () => () => {};

/** The pairing's sidebar rows. A single thread update keeps the other rows' identities. */
export class OverviewThreads {
  private rows: ui.Thread[] = [];
  private positions = new Map<string, number>();
  private listeners = new Set<() => void>();

  snapshot = () => this.rows;
  thread = (id: string | undefined) => {
    const index = id ? this.positions.get(id) : undefined;

    return index === undefined ? undefined : this.rows[index];
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  update = (apply: (rows: ui.Thread[]) => ui.Thread[]) => {
    const rows = apply(this.rows);

    if (rows === this.rows) return;
    this.positions = new Map(rows.map((thread, index) => [thread.id, index]));
    this.publish(rows);
  };

  upsert = (thread: ui.Thread) => {
    const index = this.positions.get(thread.id);

    if (index !== undefined && this.rows[index] === thread) return;
    const rows = this.rows.slice();

    if (index === undefined) {
      this.positions.set(thread.id, rows.length);
      rows.push(thread);
    } else rows[index] = thread;

    this.publish(rows);
  };

  private publish(rows: ui.Thread[]) {
    this.rows = rows;

    for (const listener of this.listeners) listener();
  }
}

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
