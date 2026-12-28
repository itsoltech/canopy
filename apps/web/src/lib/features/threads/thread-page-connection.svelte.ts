import type { ui } from "@canopy/contracts";
import { untrack } from "svelte";
import { goto } from "$app/navigation";
import { awayReason } from "#lib/features/computers/computers.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import type { ThreadWorkspace } from "#lib/features/workspace/thread-workspace.svelte.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { threadCreationHandoff } from "./thread-creation.svelte.ts";
import { rememberThreadPlacement } from "./thread-placement.svelte.ts";
import { openThreadMemory, threadViews } from "./thread-views.ts";

/** What the thread page reads to open its thread, live. */
export interface ThreadPageConnectionHost {
  readonly threadId: () => string;
  /** The thread from GetThread; read once per thread id, untracked. */
  readonly seed: () => ui.Thread | undefined;
  readonly overview: OverviewState;
  readonly workspace: ThreadWorkspace;
}

/**
 * Opens the thread page's thread: its kept client state, the live stream, a creation still being handed off, where
 * it runs and whether that computer is away. Call once, during the page's initialisation: it creates the page's
 * first effects in their original order.
 */
export function openThreadPageConnection({ threadId, seed, overview, workspace }: ThreadPageConnectionHost) {
  // Recently opened threads keep their client state (items, older pages, folds, row heights): a return shows it
  // as it was left and syncs only what changed. A first open is seeded with the thread from GetThread so the header
  // and composer render before the stream. Only the thread id selects it: a later `data` refresh (form actions
  // invalidate) must not reconnect.
  const memory = $derived(openThreadMemory(threadId(), untrack(seed)));

  const view = $derived(memory.view);

  // Start the watch before mounting the timeline. Sync can overlap layout, and the composer
  // still waits for the live checkpoint of this thread before it accepts input.
  $effect.pre(() => {
    const id = threadId();
    const current = memory.view;
    const hide = threadViews.show(id);

    const disconnect = current.connect(id, () =>
      overview.connection === "live" ? overview.threads.get(id)?.status : undefined,
    );

    return () => {
      disconnect();
      hide();
    };
  });

  const thread = $derived(view.thread);

  workspace.bindCheckout(() => thread);

  const hiddenTurns = $derived(
    new Set(view.ownTurns.filter((turn) => turn.withdrawn || turn.rewindId).map((turn) => turn.id)),
  );

  $effect(() => {
    const panel = workspace.models;
    const creative = workspace.creative;

    if (!view.loaded || view.thread?.id !== panel.threadId) return;
    const entries = view.ownEntries;
    const hidden = hiddenTurns;
    untrack(() => {
      panel.sync(entries, hidden);
      creative.sync(entries, hidden);
    });
  });

  const preparationRequestId = $derived(thread?.preparationRequestId);
  const readHandoff = threadCreationHandoff(() => ({ threadId: threadId(), requestId: preparationRequestId }));
  const handoff = $derived(readHandoff());

  // Keep the same scene while the final thread and its first timeline rows come into view.
  const preparing = $derived(Boolean(handoff && preparationRequestId));

  const worktreeRemoved = $derived(Boolean(thread?.worktree?.removedAt));

  // An old link of a thread that moved to another computer: the gateway follows the move; open its new id (stage 8).
  $effect(() => {
    if (!thread || thread.id === threadId() || thread.id.split("~")[0] !== threadId().split("~")[0]) return;
    // toast reads and changes its reactive queue; it must not become a dependency of this redirect.
    untrack(() => {
      toast(`Moved to ${overview.machine(thread.nodeId) ?? "this computer"}`);
      void goto(`/threads/${thread.id}`, { replaceState: true });
    });
  });

  const placement = rememberThreadPlacement(() => thread, overview);

  // A thread whose home is a linked computer: read and driven there, unusable while that computer is away.
  const away = $derived(thread?.nodeId ? awayReason(overview.computer(thread.nodeId)) : undefined);

  $effect(() => {
    if (thread?.deletedAt) void goto("/threads/new");

    if (away || worktreeRemoved || placement.worker?.online === false) view.clearLiveActivity();
  });

  return {
    get memory() {
      return memory;
    },
    get view() {
      return view;
    },
    get thread() {
      return thread;
    },
    get preparationRequestId() {
      return preparationRequestId;
    },
    get handoff() {
      return handoff;
    },
    get preparing() {
      return preparing;
    },
    get worktreeRemoved() {
      return worktreeRemoved;
    },
    get worker() {
      return placement.worker;
    },
    get project() {
      return placement.project;
    },
    get away() {
      return away;
    },
  };
}
