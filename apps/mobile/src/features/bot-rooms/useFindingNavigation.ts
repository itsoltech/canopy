import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { BotTimelineRow } from "@canopy/domain/bot-chat";
import type { Connection } from "../../state/stream";
import type { bots } from "@canopy/contracts";
import type { useFollowingList } from "../../ui/useFollowingList";

/** Page backwards for a linked message, then let the inverted list measure the target before its final scroll. */
export function useFindingNavigation(
  rows: BotTimelineRow[],
  conversation: bots.BotConversation | undefined,
  following: ReturnType<typeof useFollowingList<BotTimelineRow>>,
  history: { loading: boolean; error: string; load: () => Promise<void> },
  connection: Connection,
  visible: ReadonlyMap<string, number>,
) {
  const [request, setRequest] = useState<{ id: string }>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const attempts = useRef(0);
  const page = useRef<bigint | undefined>(undefined);
  const before = conversation?.historyBeforeSeq;

  const reveal = useEffectEvent(() => {
    if (!request) return;

    if (visible.has(request.id)) {
      setRequest(undefined);

      return;
    }

    const index = rows.findIndex((r) => r.kind === "message" && r.message.id === request.id);

    if (index >= 0) {
      following.reader.seek(true);
      following.list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });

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
      setError("Could not locate this reply. Reopen the finding to try again.");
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

  return {
    error,
    open: (id: string) => {
      clearTimeout(timer.current);
      attempts.current = 0;
      page.current = undefined;
      setRequest({ id });
      setError("");
    },
    failed: ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      following.list.current?.scrollToOffset({ offset: Math.max(0, averageItemLength * index), animated: false });

      if (!request) return;
      clearTimeout(timer.current);

      if (++attempts.current > 4) {
        setRequest(undefined);
        setError("Could not locate this reply. Reopen the finding to try again.");

        return;
      }

      timer.current = setTimeout(() => setRetry((n) => n + 1), 90);
    },
  };
}
