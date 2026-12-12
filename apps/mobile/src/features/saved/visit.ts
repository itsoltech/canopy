import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Alert } from "react-native";
import type { ui, Item } from "@canopy/contracts";
import { includesRevision, isSavableReply, revisionQuote } from "@canopy/client-state/saved-replies";
import type { ThreadScrollPosition } from "@canopy/client-state/thread-scroll";
import type { QueryCache } from "@canopy/domain/shared-query";
import { loadThreadItem } from "@canopy/domain/thread-content";
import { useSession } from "../../state/session";
import type { ThreadState } from "../threads/ThreadScreen";
import { scrollTurnKey } from "../threads/useThreadScrollMemory";
import { key, useSavedReplies } from "./replies";

interface Visit {
  reply: ui.SavedReply;
  revise: boolean;
}

// One pending tap per pairing. Route parameters never authorize a draft edit.
const pending = new WeakMap<QueryCache, Visit>();
const listeners = new Set<() => void>();

export function requestVisit(cache: QueryCache, visit: Visit) {
  pending.set(cache, visit);

  for (const notify of listeners) notify();

  // On wide screens the target can already have focus. Replacing it would discard the pending jump.
  return pending.has(cache);
}

function useVisit(id: string, cache: QueryCache) {
  const [visit, setVisit] = useState<Visit>();
  useFocusEffect(
    useCallback(() => {
      const take = () => {
        const next = pending.get(cache);

        if (next?.reply.threadId !== id) return;
        pending.delete(cache);
        setVisit(next);
      };

      listeners.add(take);
      take();

      return () => {
        listeners.delete(take);
        setVisit(undefined);
      };
    }, [cache, id]),
  );

  return { visit, setVisit };
}

function addRevision(state: ThreadState, reply: ui.SavedReply, source: Item | undefined, expand: () => void) {
  const composer = state.composerBridge.current;

  if (
    !composer ||
    state.blocked ||
    state.draftLocked ||
    state.archived ||
    state.thread?.import?.mode === "history" ||
    !source ||
    source.itemId !== reply.itemId ||
    !isSavableReply(source) ||
    source.content.case !== "agentMessage"
  ) {
    Alert.alert("Could not add the quote", "Open the message composer and try again.");

    return;
  }

  expand();

  if (includesRevision(composer.quotes.quotes, reply)) return;
  composer.quotes.add(revisionQuote(reply, source.content.value.text));
}

export function useSavedReplyVisit(state: ThreadState, expand: () => void) {
  const { client, queries, online } = useSession();
  const { visit, setVisit } = useVisit(state.id, queries);
  const list = useSavedReplies();
  const [anchor, setAnchor] = useState<ThreadScrollPosition>();
  const { snapshot, history, threadVisible, stream } = state;
  const { loading, error } = history;
  const live = useRef({ state, expand });
  live.current = { state, expand };

  useEffect(() => {
    if (!visit || !threadVisible) return;
    const { reply, revise } = visit;
    const { threadId, turnId, itemId } = reply;

    const unavailable = () => {
      queries.invalidate(key);
      setVisit(undefined);
      Alert.alert("Could not open this reply", "Check Review later and try again.");
    };

    if (!online || !client || stream.connection === "error" || list.error) return unavailable();

    if (stream.connection !== "live" || !list.loaded) return;

    if (
      snapshot?.thread?.id !== threadId ||
      snapshot.thread.deletedAt ||
      !list.data?.replies.some((r) => r.id === reply.id)
    )
      return unavailable();

    const turn = snapshot.turns.find((t) => t.id === turnId && !t.inherited && !t.rewindId && !t.withdrawn);
    const entry = snapshot.items.find((row) => row.turnId === turnId && !row.inherited && row.item?.itemId === itemId);

    if (!turn || !entry) {
      if (loading) return;

      if (error || !(snapshot.historyHasMore || snapshot.historyItemsHasMore)) return unavailable();
      void live.current.state.history.load();

      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const reference = entry.contentRef;
    const api = client.api;

    const open = async () => {
      const source =
        revise && reference
          ? await loadThreadItem(
              reference,
              (offset, length) =>
                api.getThreadSyncContent({ threadId, sha256: reference.sha256, offset, length }, { signal }),
              signal,
              threadId,
            )
          : entry.item;

      if (signal.aborted) return;
      const parent = scrollTurnKey(turn);
      setAnchor({ mode: "anchor", key: `${parent}/item:${itemId}`, parent, offset: 0 });
      setVisit(undefined);

      if (revise) addRevision(live.current.state, reply, source, live.current.expand);
    };

    void open().catch(() => {
      if (!signal.aborted) unavailable();
    });

    return () => controller.abort();
  }, [
    visit,
    threadVisible,
    client,
    queries,
    online,
    snapshot,
    stream.connection,
    list.error,
    list.loaded,
    list.data,
    loading,
    error,
    setVisit,
  ]);

  return anchor;
}
