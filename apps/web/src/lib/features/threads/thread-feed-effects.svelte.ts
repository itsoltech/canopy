import type { NearbyRows } from "#lib/shared/ui/virtual/viewport.ts";
import { hasWorkHistoryGap } from "./work-history.ts";
import type { FeedRow } from "./feed.ts";
import { untrack } from "svelte";
import type { WorkFolds, FoldReader } from "./work-folds.svelte.ts";
import type { ThreadState } from "./thread-state.svelte.ts";

/** Apply fold preferences before rendering without subscribing to the fold choices being updated. */
export function syncWorkFolds(
  read: () => {
    folds: WorkFolds;
    view: ThreadState;
    reader: FoldReader | undefined;
    preferences: { workWhileWorking: string; workAfterTurn: string };
  },
) {
  $effect.pre(() => {
    const { folds, view, reader, preferences } = read();
    const turns = [...view.inheritedTurns, ...view.ownTurns];
    const entries = [...view.inheritedEntries, ...view.ownEntries];
    const notices = view.notices;

    const settings = {
      expandWhileWorking: preferences.workWhileWorking === "expanded",
      keepAfterTurn: preferences.workAfterTurn === "keep-open",
    };

    const live = view.connection === "live";

    untrack(() => folds.update(turns, entries, notices, reader, settings, live));
  });
}

const HISTORY_MARGIN_PX = 240;

/** Prefetch while a gap or the start is nearby. A click explicitly reads up to the selected turn. */
export function workHistoryReader(
  view: () => ThreadState,
  rows: () => readonly FeedRow[],
  nearbyRows: (margin: number) => NearbyRows | undefined,
) {
  let generation = 0;

  $effect.pre(() => {
    view();

    return () => {
      generation++;
    };
  });

  const historyToPrefetch = $derived.by(() => {
    const { hasMore, history } = view();

    if (!hasMore || history.loading || history.error) return;
    const range = nearbyRows(HISTORY_MARGIN_PX);

    if (range && (range.includesListStart || hasWorkHistoryGap(rows(), range.start, range.end))) return history;
  });

  $effect(() => {
    const history = historyToPrefetch;

    if (!history) return;
    // Let the feed restore its reading anchor after a prepend before requesting another page.
    const frame = requestAnimationFrame(() => void history.load());

    return () => cancelAnimationFrame(frame);
  });

  async function show(key: string) {
    const opened = generation;
    const state = view();

    while (opened === generation && rows().some((row) => row.key === key)) {
      const before = state.snapshot;
      await state.history.load();
      const after = state.snapshot;

      if (!before || !after || after.historyVersion !== before.historyVersion) return;

      if (
        after.historyBeforeItemId === before.historyBeforeItemId &&
        after.historyBeforeTurnId === before.historyBeforeTurnId
      )
        return;
    }
  }

  return { show };
}
