import type { ui } from "@canopy/contracts";
import type { ThreadScrollPosition } from "@canopy/client-state/thread-scroll";
import { untrack } from "svelte";
import type { ComposerFold } from "./components/composer-fold.svelte.ts";
import type { ThreadRewind } from "./rewind-state.svelte.ts";
import { threadScrollMemory } from "./thread-scroll-memory.svelte.ts";
import type { ThreadState } from "./thread-state.svelte.ts";
import type { ThreadMemory } from "./thread-views.ts";

/** What the thread page's feed is built from, live. */
export interface ThreadFeedRowsHost {
  readonly threadId: () => string;
  readonly memory: () => ThreadMemory;
  readonly view: () => ThreadState;
  readonly thread: () => ui.Thread | undefined;
  readonly composer: () => ComposerFold;
  readonly rewind: () => ThreadRewind;
  readonly working: () => boolean;
  /** Where a thread being created hands its reading position over; read once per thread, untracked. */
  readonly creationScroll: () => ThreadScrollPosition | undefined;
  readonly threadTitle: (id: string) => string | undefined;
}

/**
 * The thread page's feed: inherited history (folded), the thread's own timeline, the working indicator, steers on
 * their way (queued inputs are in the queue panel above the composer), and where the reader was. Call once, during
 * the page's initialisation: it creates the feed's opening effects in their original order.
 */
export function threadFeedRows(host: ThreadFeedRowsHost) {
  // The composer and reading position follow the thread's timeline.
  let atEnd = $state(true);
  // One builder per thread keeps unchanged rows identical, so a delta re-renders one row.
  let historyOpen = $state(false);

  // Ended turns fold their work into "Worked for …"; which folds are open, per thread.
  const folds = $derived(host.memory().folds);
  const builder = $derived(host.memory().builder);
  const forkSourceId = $derived(host.thread()?.forkSourceThreadId);

  const scrollMemory = $derived(
    threadScrollMemory(
      host.threadId(),
      host.composer().compaction,
      (value) => host.composer().set(value),
      untrack(host.creationScroll),
    ),
  );

  // The composer starts as the thread was left (compact where the reader had scrolled up) in its first frame,
  // not as the previous thread had it.
  $effect.pre(() => {
    const opening = scrollMemory;

    untrack(() => {
      const anchored = opening.initial?.mode === "anchor";
      atEnd = !anchored;

      if (anchored) opening.restored(false);
      const composer = host.composer();
      composer.set(composer.compaction.compact);
    });
  });

  const rows = $derived.by(() => {
    const view = host.view();

    return builder.build({
      entries: view.ownEntries,
      turns: view.ownTurns,
      notices: view.notices,
      results: view.turnResults,
      steers: view.steers,
      steering: view.steering,
      working: host.working(),
      threadTitle: host.threadTitle,
      forkSourceId,
      inheritedEntries: view.inheritedEntries,
      inheritedTurns: view.inheritedTurns,
      historyOpen,
      openWork: folds.open,
      openGroups: folds.groups,
      historyItemsHasMore: view.historyItemsHasMore,
      openRewinds: host.rewind().open,
    });
  });

  $effect.pre(() => {
    void host.threadId();
    historyOpen = false;
  });

  return {
    get atEnd() {
      return atEnd;
    },
    set atEnd(value: boolean) {
      atEnd = value;
    },
    get historyOpen() {
      return historyOpen;
    },
    set historyOpen(value: boolean) {
      historyOpen = value;
    },
    get folds() {
      return folds;
    },
    get scrollMemory() {
      return scrollMemory;
    },
    get rows() {
      return rows;
    },
  };
}
