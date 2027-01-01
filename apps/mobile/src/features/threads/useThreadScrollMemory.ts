import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AppState, type FlatListProps } from "react-native";
import { useFocusEffect } from "expo-router";
import {
  useAnimatedScrollHandler,
  useComposedEventHandler,
  type ScrollHandlerProcessed,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { restoreThreadAnchor, threadAnchorOffset, type ThreadScrollPosition } from "@canopy/client-state/thread-scroll";
import { useDevicePreferences } from "../settings/device-preferences";
import type { useFollowingList } from "../../ui/useFollowingList";
import type { ScrollItem } from "../../ui/thread-scroll-items";
import { timelineRowKey, type TimelineRow } from "./timeline-entries";

function useBackgroundCapture(capture: () => void) {
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") capture();
    });

    return () => subscription.remove();
  }, [capture]);
}

function measureVisibleAnchor(
  items: ReadonlyMap<string, ScrollItem>,
  visible: ReadonlySet<string>,
  edge: number,
  height: number,
  isCurrent: () => boolean,
  onAnchor: (position: ThreadScrollPosition) => void,
) {
  const targets: [string, ScrollItem][] = [];

  for (const entry of items) {
    if (visible.size === 0 || visible.has(entry[1].parent)) targets.push(entry);
  }

  const measured = targets.length > 0 ? targets : [...items];
  const candidates: { key: string; parent: string; top: number; height: number }[] = [];
  let pending = measured.length;

  for (const [key, item] of measured) {
    item.node.measureInWindow((_x, top, _w, itemHeight) => {
      if (itemHeight > 0 && top + itemHeight > edge + 1 && top < edge + height)
        candidates.push({ key, parent: item.parent, top, height: itemHeight });

      if (--pending !== 0 || !candidates.length || !isCurrent()) return;
      const first = candidates.sort((a, b) => a.top - b.top)[0];

      if (first) onAnchor({ mode: "anchor", key: first.key, parent: first.parent, offset: edge - first.top });
    });
  }
}

/** Speech may have moved from a standalone cell into a turn since the last visit. */
function useInitialPosition(id: string, parents: ReadonlyMap<string, string>) {
  const preferences = useDevicePreferences();
  const [saved] = useState(() => preferences.readThreadScroll(id));
  const parent = saved?.mode === "anchor" && saved.parent ? parents.get(saved.parent) : undefined;

  return useMemo(() => {
    if (!parent || saved?.mode !== "anchor" || !saved.parent) return saved;

    return { ...saved, parent, key: parent + saved.key.slice(saved.parent.length) };
  }, [saved, parent]);
}

/** Restore only the already loaded window. Native list measurement retries are bounded, never history reads. */
export function useThreadScrollMemory(
  id: string,
  rows: readonly TimelineRow[],
  parents: ReadonlyMap<string, string>,
  loaded: boolean,
  following: ReturnType<typeof useFollowingList<TimelineRow>>,
  onScroll: ScrollHandlerProcessed,
  readHistory: () => void,
  preparingReader = false,
) {
  const preferences = useDevicePreferences();
  const latest = useRef({ preferences, rows, loaded, following, readHistory, preparingReader });
  useLayoutEffect(() => {
    latest.current = { preferences, rows, loaded, following, readHistory, preparingReader };
  });
  const [items] = useState(() => new Map<string, ScrollItem>());
  const initial = useInitialPosition(id, parents);
  const [positioned, setPositioned] = useState(false);
  const done = useRef(false);
  const retries = useRef(0);
  const frame = useRef(0);
  const active = useRef(true);
  const captureVersion = useRef(0);
  const viewableTurns = useRef<ReadonlySet<string>>(new Set());

  const save = useCallback(
    (position: ThreadScrollPosition) => {
      const { preferences } = latest.current;
      preferences.saveThreadScroll(id, position);
    },
    [id],
  );

  const capture = useCallback(() => {
    if (!done.current || !active.current) return;
    const version = ++captureVersion.current;
    const { following } = latest.current;

    if (following.isFollowing()) return save({ mode: "following" });
    following.list.current
      ?.getNativeScrollRef()
      ?.measureInWindow((_x: number, edge: number, _w: number, height: number) =>
        measureVisibleAnchor(
          items,
          viewableTurns.current,
          edge,
          height,
          () => captureVersion.current === version,
          save,
        ),
      );
  }, [items, save]);

  const finish = useCallback((followingEnd: boolean) => {
    if (!active.current) return;
    const { following } = latest.current;

    if (followingEnd) following.resumeFollowing();
    else {
      following.finishReading();

      if (!latest.current.preparingReader && !following.isFollowing()) latest.current.readHistory();
    }

    done.current = true;
    setPositioned(true);
  }, []);

  const restore = useCallback(
    function restore() {
      if (!active.current || !latest.current.loaded || done.current) return;

      const { following, rows } = latest.current;

      if (initial?.mode !== "anchor") return finish(!latest.current.preparingReader);

      const target = restoreThreadAnchor(initial, rows.map(timelineRowKey));

      if (!target || retries.current++ >= 60) return finish(true);
      const item = items.get(initial.key);

      if (!item) {
        // Restoring a reading position: the feed must not pull it back to the end meanwhile.
        following.anchoring.set(true);
        following.list.current?.scrollToIndex({ index: target.index, animated: false, viewPosition: 1 });
      } else
        following.list.current?.getNativeScrollRef()?.measureInWindow((_x: number, edge: number) => {
          item.node.measureInWindow((_x, top, _w, height) => {
            if (!active.current || done.current || height <= 0) return;
            const delta = top - edge + threadAnchorOffset(initial.offset, height);
            const current = following.scrollY.get();
            const offset = Math.max(following.minimum.get(), current - delta);

            if (Math.abs(delta) < 1 || Math.abs(offset - current) < 1) return finish(false);

            following.anchoring.set(true);
            following.correctReading(offset);
          });
        });
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(restore);
    },
    [initial, items, finish],
  );

  // A short thread fills the viewport-high content container both before and after it loads, so no layout or
  // content size event reports its arrival (a new thread's first message).
  useEffect(() => {
    if (loaded) restore();
  }, [loaded, restore]);

  useScrollLifecycle(capture, active, frame);

  const memoryScroll = useAnimatedScrollHandler({
    onEndDrag: () => scheduleOnRN(capture),
    onMomentumEnd: () => scheduleOnRN(capture),
  });

  const onViewableItemsChanged = useCallback<NonNullable<FlatListProps<TimelineRow>["onViewableItemsChanged"]>>(
    (info) => {
      const next = new Set<string>();

      for (const entry of info.viewableItems) if (entry.key) next.add(entry.key);
      viewableTurns.current = next;

      if (done.current) capture();
    },
    [capture],
  );

  const onScrollToIndexFailed: FlatListProps<TimelineRow>["onScrollToIndexFailed"] = (info) => {
    if (done.current) return;
    following.list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
  };

  return {
    items,
    target: initial?.mode === "anchor" ? initial.key : undefined,
    positioned,
    restore,
    onScroll: useComposedEventHandler([onScroll, memoryScroll]),
    onScrollToIndexFailed,
    onViewableItemsChanged,
  };
}

function useScrollLifecycle(capture: () => void, active: RefObject<boolean>, frame: RefObject<number>) {
  useFocusEffect(
    useCallback(() => {
      active.current = true;

      return () => {
        capture();
        active.current = false;
        cancelAnimationFrame(frame.current);
      };
    }, [capture, active, frame]),
  );
  useBackgroundCapture(capture);
}
