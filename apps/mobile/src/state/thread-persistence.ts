import { useEffect, useMemo, useRef, useState } from "react";
import type { ui } from "@canopy/contracts";
import { useSession } from "./session";
import { mobileCacheLoaded } from "../features/settings/client-diagnostics";
import { MobileThreadView } from "../storage/thread-view";

/** Each thread owns its cache load, save timer and reset fence. */
export function useThreadPersistence(id: string) {
  const { threadCache, active } = useSession();
  const current = useMemo(() => threadCache?.open(id) ?? new MobileThreadView(undefined), [id, threadCache]);
  const [state, setState] = useState({ view: current, snapshot: current.current, loaded: false });
  const saving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const snapshot = state.view === current ? state.snapshot : current.current;

  const setSnapshot = (next: ui.ThreadSnapshot | undefined) =>
    setState((previous) =>
      previous.loaded && previous.view === current && previous.snapshot === next
        ? previous
        : { view: current, snapshot: next, loaded: true },
    );

  useEffect(() => {
    let cancelled = false;
    const leave = threadCache?.views.show(id);
    void (threadCache?.load(id) ?? Promise.resolve(undefined))
      .catch(() => undefined)
      .then((cached) => {
        if (cancelled) return;

        if (cached?.thread) mobileCacheLoaded();
        current.current = current.current ?? cached;
        setState({ view: current, snapshot: current.current, loaded: true });
      });

    return () => {
      cancelled = true;
      leave?.();
    };
  }, [id, threadCache, current]);
  useEffect(() => {
    if (!active || !snapshot || !threadCache || saving.current) return;
    saving.current = setTimeout(() => {
      saving.current = undefined;

      if (current.current?.syncCursor) void threadCache.checkpoint(current.current).catch(() => {});
    }, 2000);
  }, [active, snapshot, threadCache, current]);
  useEffect(() => {
    // Backgrounding can suspend JS. A normal unmount is saved by the retained view's idle callback.
    if (!active && current.current?.syncCursor) void threadCache?.save(current.current).catch(() => {});

    return () => {
      clearTimeout(saving.current);
      saving.current = undefined;
    };
  }, [active, threadCache, current]);

  return {
    snapshot,
    current,
    view: current,
    setSnapshot,
    loaded: state.view === current && state.loaded,
    reset() {
      clearTimeout(saving.current);
      saving.current = undefined;

      if (current.current) current.current = { ...current.current, cursor: "", syncCursor: undefined };
      void threadCache?.remove(id);
    },
  };
}
