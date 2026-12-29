import { Provider, type ui } from "@canopy/contracts";
import { policyReports, policyReviewText } from "@canopy/client-state/failure-presentation";
import { turnQuoteTime } from "#lib/features/quotes/inline.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { provideThreadDirectory, type ComposerReaders } from "./thread-directory.ts";
import type { ThreadState } from "./thread-state.svelte.ts";
import { isTerminal } from "./timeline.ts";
import { replyDirectory } from "./reply-directory.ts";
import { threadSandboxRefusal } from "./sandbox-profiles.ts";

/** Live timeline context shared by message actions, quotes and provider items. */
export function providePageDirectory(
  source: () => {
    id: string;
    view: ThreadState;
    readOnly: boolean;
    canFork: boolean;
  },
  lookup: (id: string) => ui.Thread | undefined,
  reveal: (quote: ui.Quote) => Promise<boolean>,
) {
  const overview = useOverview();

  let readSelection = $state.raw<ComposerReaders>();

  function sendBlockedReason() {
    const thread = source().view.thread;

    return threadSandboxRefusal(thread, thread && overview.worker(thread.workerId));
  }

  provideThreadDirectory({
    get currentId() {
      return source().id;
    },
    get readOnly() {
      return source().readOnly;
    },
    get sendBlockedReason() {
      return sendBlockedReason();
    },
    get composerSelection() {
      return readSelection?.message(source().id);
    },
    get modelSelection() {
      return readSelection?.model(source().id);
    },
    bindComposerSelection(read) {
      readSelection = read;

      return () => {
        if (readSelection === read) readSelection = undefined;
      };
    },
    ...replyDirectory(source, sendBlockedReason),
    get replySuggestions() {
      return source().view.replySuggestions;
    },
    get latestTurnId() {
      return source().view.turns.findLast(
        (turn) => !turn.rewindId && !turn.withdrawn && (turn.status !== "queued" || turn.dispatched),
      )?.id;
    },
    get policyReview() {
      const { view } = source();
      const paused = view.thread?.policyPausedTurnId ?? "";
      const text = () => policyReviewText(view.ownTurns, view.steers, paused);

      return {
        text: text(),
        reports: policyReports(view.ownTurns),
        hasMore: view.hasMore,
        load: (signal: AbortSignal) =>
          view.history.loadUntil(() => view.thread?.policyPausedTurnId !== paused || Boolean(text()), signal),
      };
    },
    thread: lookup,
    awaiting: (id) =>
      source().view.pending.some((interaction) => interaction.itemId === id && !interaction.asynchronous),
    goal: (id) => (source().view.goal?.id === id ? source().view.goal : undefined),
    turnEnded: (id) => {
      const turn = source().view.turns.find((entry) => entry.id === id);

      return turn !== undefined && isTerminal(turn.status);
    },
    steer: (id) => source().view.steers.find((steer) => steer.id === id),
    quoteTime: (id) => turnQuoteTime(source().view.turns.find((turn) => turn.id === id)),
    item: (id) => source().view.ownEntries.find((entry) => entry.id === id)?.item,
    delivery: (id) => source().view.deliveries.get(id),
    get canFork() {
      return source().canFork;
    },
    get canRewind() {
      const { view, readOnly } = source();
      const thread = view.thread;

      return (
        !readOnly &&
        thread?.runtime === "worker" &&
        thread.provider !== Provider.ANTIGRAVITY &&
        thread.provider !== Provider.ACP &&
        !thread.spawnedByAgent &&
        !thread.scheduleId &&
        thread.status !== "archived" &&
        !thread.rewindPending
      );
    },
    revealQuote: reveal,
  });
}
