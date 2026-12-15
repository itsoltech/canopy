import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import type { ui } from "@canopy/contracts";
import type { WorkspaceStore } from "@canopy/domain/workspace";
import { getCurrentRoute } from "../../state/current-route";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { toast } from "../../ui/Toast";
import { useContentInsets } from "../../ui/ScreenFrame";
import { motion } from "../../ui/motion";
import type { ThreadState } from "./ThreadScreen";
import { timelineRowKey, type TimelineRow } from "./timeline-entries";
import type { useThreadScrollMemory } from "./useThreadScrollMemory";

type Destination = Pick<ui.ProjectMessageMatch, "threadId" | "sourceThreadId" | "turnId" | "itemId">;

type Memory = ReturnType<typeof useThreadScrollMemory>;

// Hold only the destination during navigation. Neither the query nor the result travels in the route.
const pending = new WeakMap<WorkspaceStore, Destination>();

function unavailable() {
  toast("Could not open this message. Search again to see the latest results.");
}

export function useOpenProjectMessage(onClose: () => void) {
  const { workspace } = useSession();
  const { openThread } = useLayout();

  return useCallback(
    ({ threadId, sourceThreadId, turnId, itemId }: Destination) => {
      onClose();
      pending.set(workspace, { threadId, sourceThreadId, turnId, itemId });
      // Selecting the conversation also notifies an already mounted timeline (including a tablet's detail pane).
      workspace.view(threadId).select("thread");
      const { pathname, id } = getCurrentRoute();

      if (!pathname.startsWith("/thread/") || id !== threadId) openThread(threadId);
    },
    [workspace, openThread, onClose],
  );
}

function useDestination(id: string) {
  const { workspace } = useSession();
  const [target, setTarget] = useState<Destination>();

  useFocusEffect(
    useCallback(() => {
      function receive() {
        const next = pending.get(workspace);

        if (next?.threadId !== id) return;
        pending.delete(workspace);
        setTarget(next);
      }

      receive();
      const unsubscribe = workspace.subscribe(receive);

      return () => {
        unsubscribe();
        setTarget(undefined);
      };
    }, [workspace, id]),
  );

  return { target, setTarget };
}

function locate(
  target: Destination,
  snapshot: ui.ThreadSnapshot,
  rows: readonly TimelineRow[],
  parents: ReadonlyMap<string, string>,
) {
  const { turnId, threadId, sourceThreadId, itemId } = target;
  const matches = (turn: ui.Turn) => turn.id === turnId && (turn.fromThreadId || threadId) === sourceThreadId;

  // A persistent background item can create a placeholder before its real turn's page has arrived.
  if (turnId && !snapshot.turns.some(matches)) return;

  const item =
    itemId &&
    snapshot.items.find(
      (entry) =>
        entry.turnId === turnId && (entry.fromThreadId || threadId) === sourceThreadId && entry.item?.itemId === itemId,
    );

  if (itemId && !item) return;
  const speechParent = !turnId && item && parents.get(`${item.fromThreadId}:item:${itemId}`);

  const index = rows.findIndex((entry) =>
    "item" in entry
      ? !turnId && entry.item.itemId === itemId && (entry.fromThreadId || threadId) === sourceThreadId
      : speechParent
        ? timelineRowKey(entry) === speechParent
        : Boolean(turnId) && matches(entry) && !entry.rewindId && !entry.withdrawn && entry.status !== "queued",
  );

  const match = rows[index];

  if (!match) return;

  const row = itemId ? `item:${itemId}` : "input";
  const parent = timelineRowKey(match);

  return { index, parent, row, key: `${parent}/${row}` };
}

/** Wait for the live window and the normal initial scroll before requesting older pages. */
export function useProjectMessageJump(
  state: ThreadState,
  rows: readonly TimelineRow[],
  parents: ReadonlyMap<string, string>,
  memory: Memory,
  readHistory: () => void,
) {
  const { target, setTarget } = useDestination(state.id);
  const { snapshot, history, following, stream, threadVisible } = state;
  const ready = stream.connection === "live" && memory.positioned && threadVisible;
  const found = target && ready && snapshot ? locate(target, snapshot, rows, parents) : undefined;
  const [marked, setMarked] = useState<{ parent: string; row: string }>();
  const cancel = useCallback(() => setTarget(undefined), [setTarget]);

  useEffect(() => {
    if (!target || found) return;

    if (!threadVisible) return cancel();

    if (stream.connection === "error" || stream.connection === "unavailable" || stream.connection === "offline") {
      cancel();
      unavailable();

      return;
    }

    if (!ready || !snapshot || history.loading) return;

    if ((snapshot.historyHasMore || snapshot.historyItemsHasMore) && !history.error) {
      void history.load();

      return;
    }

    cancel();
    unavailable();
  }, [target, found, ready, snapshot, history, stream.connection, threadVisible, cancel]);

  const { top: header } = useContentInsets();
  const latest = useRef({ following, readHistory, header });
  useLayoutEffect(() => {
    latest.current = { following, readHistory, header };
  });

  const index = found?.index;
  const key = found?.key;
  const parent = found?.parent;
  const row = found?.row;

  useEffect(() => {
    if (!key || !parent || !row || index === undefined) return;

    return scrollToMessage(latest, memory.items, key, index, (success) => {
      cancel();

      if (success) setMarked({ parent, row });
      else unavailable();
    });
  }, [target, key, parent, row, index, memory.items, cancel]);

  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => setMarked(undefined), 1600);

    return () => clearTimeout(timer);
  }, [marked]);

  return { highlight: found ?? marked, pending: !!target, cancel };
}

/** Approximate the inverted list index until mounted, then measure the message inside its variable-height turn. */
function scrollToMessage(
  latest: React.RefObject<{ following: ThreadState["following"]; readHistory: () => void; header: number }>,
  items: Memory["items"],
  key: string,
  index: number,
  finish: (success: boolean) => void,
) {
  let stopped = false;
  let attempts = 0;
  let visible = false;
  let previousOffset: number | undefined;
  const started = Date.now();
  latest.current.following.anchoring.set(true);

  function complete(success: boolean) {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    finish(success);
  }

  function align() {
    const { following } = latest.current;
    const list = following.list.current;
    const item = items.get(key);

    if (attempts++ >= 30) return complete(visible);

    if (!item) {
      list?.scrollToIndex({ index, animated: false, viewPosition: 0.5 });

      return;
    }

    list?.getNativeScrollRef()?.measureInWindow((_x: number, edge: number, _w: number, height: number) => {
      item.node.measureInWindow((_left, top, _width, size) => {
        if (stopped || height <= 0) return;

        if (size <= 0) {
          list?.scrollToIndex({ index, animated: false, viewPosition: 0.5 });

          return;
        }

        const current = following.scrollY.get();
        const start = edge + latest.current.header;
        const offset = Math.max(following.minimum.get(), current - (top - start - 16));
        visible = top + size > start && top < edge + height;
        const settled = Math.abs(offset - current) < 1 || previousOffset === offset;

        if (visible && settled && Date.now() - started >= motion.fast) return complete(true);

        if (!settled) following.correctReading(offset);
        previousOffset = offset;
      });
    });
  }

  const timer = setInterval(align, 80);
  align();

  return () => {
    stopped = true;
    clearInterval(timer);
    const { following, readHistory } = latest.current;
    following.finishReading();

    if (!following.isFollowing()) readHistory();
  };
}
