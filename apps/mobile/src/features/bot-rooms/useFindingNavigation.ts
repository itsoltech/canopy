import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { BotTimelineRow } from "@canopy/domain/bot-chat";
import type { Connection } from "../../state/stream";
import type { bots } from "@canopy/contracts";
import { motion, useReducedMotion } from "../../ui/motion";
import type { useFollowingList } from "../../ui/useFollowingList";

const missingReply = "Could not locate this reply. Reopen the finding to try again.";

/** Reveal a linked question or page backwards for a finding's reply in the inverted chat. */
export function useFindingNavigation(
  rows: BotTimelineRow[],
  conversation: bots.BotConversation | undefined,
  following: ReturnType<typeof useFollowingList<BotTimelineRow>>,
  history: { loading: boolean; error: string; load: () => Promise<void> },
  connection: Connection,
  visible: ReadonlyMap<string, number>,
) {
  const reduced = useReducedMotion();
  const [request, setRequest] = useState<{ id: string }>();
  const [highlightedQuestionId, setHighlightedQuestionId] = useState<string>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrolledIndex = useRef<number | undefined>(undefined);
  const attempts = useRef(0);
  const page = useRef<bigint | undefined>(undefined);
  const before = conversation?.historyBeforeSeq;

  const open = useCallback((id: string) => {
    clearTimeout(timer.current);
    attempts.current = 0;
    page.current = undefined;
    scrolledIndex.current = undefined;
    setHighlightedQuestionId(undefined);
    setRequest({ id });
    setError("");
  }, []);

  const reveal = useEffectEvent(() => {
    if (!request) return;

    const index = rows.findIndex((r) => (r.kind === "message" || r.kind === "question") && r.id === request.id);

    if (visible.has(request.id)) {
      clearTimeout(timer.current);
      setRequest(undefined);

      if (rows[index]?.kind !== "question") return;
      setHighlightedQuestionId(request.id);
    }

    if (index >= 0) {
      // A sliver behind the header counts as visible. Center it without restarting an ongoing jump.
      if (scrolledIndex.current === index) return;
      scrolledIndex.current = index;
      following.reader.seek(true);
      following.list.current?.scrollToIndex({ index, animated: !reduced, viewPosition: 0.5 });

      return;
    }

    // Merging an older page restarts the live watch at its checkpoint.
    if (history.loading || connection === "syncing" || connection === "connecting") return;

    if (
      connection !== "live" ||
      !conversation?.historyHasMore ||
      (history.error && page.current !== undefined) ||
      before === page.current
    ) {
      setError(missingReply);
      setRequest(undefined);

      return;
    }

    page.current = before;
    void history.load();
  });

  const reached = !!request && visible.has(request.id);
  useEffect(() => {
    if (!request) return;
    const frame = requestAnimationFrame(reveal);

    return () => cancelAnimationFrame(frame);
  }, [request, rows, before, history.loading, history.error, connection, reached, retry]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!highlightedQuestionId) return;
    const fade = setTimeout(() => setHighlightedQuestionId(undefined), motion.verySlow * 3);

    return () => clearTimeout(fade);
  }, [highlightedQuestionId]);

  return {
    error,
    open,
    highlightedQuestionId,
    failed: ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      following.list.current?.scrollToOffset({ offset: Math.max(0, averageItemLength * index), animated: false });

      if (!request) return;
      clearTimeout(timer.current);
      scrolledIndex.current = undefined;

      if (++attempts.current > 4) {
        setRequest(undefined);
        setError(
          rows[index]?.kind === "question"
            ? "Could not find this question. Tap “Your answer” to try again."
            : missingReply,
        );

        return;
      }

      timer.current = setTimeout(() => setRetry((n) => n + 1), 90);
    },
  };
}
