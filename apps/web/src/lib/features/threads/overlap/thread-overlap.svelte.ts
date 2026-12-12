import { untrack } from "svelte";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { ThreadOverlapSnapshotSchema, type ThreadOverlapSnapshot, type ui } from "@canopy/contracts";
import { threadCheckoutKey } from "@canopy/domain/git-heads";
import { THREAD_OVERLAP_CAPABILITY } from "@canopy/domain/release/protocol";
import { OVERLAP_RECENT_SECONDS } from "@canopy/domain/thread-overlap";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { awayReason } from "#lib/features/computers/computers.ts";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";

const TTL = 90_000;
const BUSY_REFRESH = 30_000;

function working(thread: ui.Thread) {
  return thread.turnStarting || thread.backgroundTasks > 0 || ["running", "waiting_input"].includes(thread.status);
}

function active(thread: ui.Thread) {
  return (
    !!thread.cwd &&
    !thread.archivedAt &&
    !thread.deletedAt &&
    !thread.worktree?.removedAt &&
    thread.runtime === "worker" &&
    !thread.preparationRequestId
  );
}

function identity(thread: ui.Thread) {
  const head = thread.worktree ?? thread.checkoutHead;

  return [threadCheckoutKey(thread), head?.branch, head?.detachedCommit];
}

function activityKey(row: ui.Thread) {
  return [row.status, row.turnStarting, row.backgroundTasks, row.lastActivityAt && timestampMs(row.lastActivityAt)];
}

function useComparison(id: () => string, scope: () => string, activity: () => string, busy: () => boolean) {
  let snapshot = $state.raw<ThreadOverlapSnapshot>();
  let error = $state("");
  let loading = $state(false);
  let read: AbortController | undefined;
  let expire: ReturnType<typeof setTimeout> | undefined;
  let next: ReturnType<typeof setTimeout> | undefined;
  let queued = false;
  let lastStart = 0;

  function schedule(delay: number) {
    clearTimeout(next);
    next = setTimeout(() => void refresh(), Math.max(delay, lastStart + 5000 - Date.now()));
  }

  async function refresh() {
    if (!scope()) return;

    if (loading) {
      queued = true;

      return;
    }

    clearTimeout(next);
    const controller = new AbortController();
    read = controller;
    loading = true;
    lastStart = Date.now();

    try {
      const result = await requestJson(
        "POST",
        `/api/threads/${encodeURIComponent(id())}/overlap`,
        {},
        20_000,
        controller.signal,
      );

      if (controller.signal.aborted) return;
      snapshot = decode(ThreadOverlapSnapshotSchema, result);
      error = "";
      clearTimeout(expire);
      expire = setTimeout(() => {
        if (snapshot?.matches.length || snapshot?.incomplete || snapshot?.noCommonBase)
          error = "This comparison expired.";
        snapshot = undefined;
      }, TTL);
    } catch {
      if (controller.signal.aborted) return;
      clearTimeout(expire);
      snapshot = undefined;
      error = "Canopy couldn’t compare these threads.";
    } finally {
      if (read === controller) {
        loading = false;

        if (queued) schedule(300);
        else if (busy()) schedule(BUSY_REFRESH);
        queued = false;
      }
    }
  }

  $effect(() => {
    void scope();

    return () => {
      clearTimeout(next);
      clearTimeout(expire);
      read?.abort();
      read = undefined;
      loading = false;
      queued = false;
      snapshot = undefined;
      error = "";
    };
  });

  $effect(() => {
    if (!scope() || !activity()) return;
    untrack(() => {
      if (loading) queued = true;
      else schedule(300);
    });
  });

  return {
    get snapshot() {
      return snapshot;
    },
    get busy() {
      return loading;
    },
    get note() {
      if (error) return error;

      if (snapshot?.noCommonBase) return "Some worktrees have no common commit. Check their history.";

      if (snapshot?.incomplete) return "Canopy couldn’t check all changes.";

      return "";
    },
    refresh,
  };
}

export type ThreadOverlapState = ReturnType<typeof useThreadOverlap>;

/** Only the visible timeline requests a comparison. Never subscribe to another thread's history. */
export function useThreadOverlap(current: () => ui.Thread | undefined, worker: () => ui.Worker | undefined) {
  const overview = useOverview();
  const capabilities = useGatewayCapabilities();
  let visible = $state(false);
  const thread = $derived(current());
  const home = $derived(overview.computer(thread?.nodeId ?? ""));

  const peers = $derived.by(() => {
    if (
      !visible ||
      !thread ||
      !active(thread) ||
      !worker()?.threadOverlap ||
      capabilities?.supportsMethod("GetThreadOverlap") === false ||
      (thread.nodeId && !home?.capabilities.includes(THREAD_OVERLAP_CAPABILITY)) ||
      overview.project(thread.projectId)?.kind === "scratch"
    )
      return [];

    const cutoff = Date.now() - OVERLAP_RECENT_SECONDS * 1000;

    return [...overview.threads.values()].filter(
      (other) =>
        other.workerId === thread.workerId &&
        other.id !== thread.id &&
        active(other) &&
        (working(other) || !other.lastActivityAt || timestampMs(other.lastActivityAt) >= cutoff),
    );
  });

  const offline = $derived(
    !worker()?.online || overview.connection !== "live" || !!(thread?.nodeId && awayReason(home)),
  );

  const scope = $derived(
    thread && peers.length && !offline ? JSON.stringify([identity(thread), ...peers.map(identity)]) : "",
  );

  const activity = $derived(thread && scope ? JSON.stringify([thread, ...peers].map(activityKey)) : "");

  const comparison = useComparison(
    () => thread?.id ?? "",
    () => scope,
    () => activity,
    () => !!thread && (working(thread) || peers.some((peer) => peer.projectId === thread.projectId && working(peer))),
  );

  const matches = $derived(
    comparison.snapshot?.matches.flatMap((match) => {
      const peer = overview.threads.get(match.threadId);

      return peer && active(peer) ? [{ peer, match }] : [];
    }) ?? [],
  );

  const warning = $derived(
    matches.some(({ match }) => !match.sharedDirectory || match.bothEdited.length)
      ? "Overlapping files"
      : matches.length
        ? "Shared directory"
        : "",
  );

  return {
    set visible(value: boolean) {
      visible = value;
    },
    get enabled() {
      return !!(
        peers.length &&
        (matches.length || comparison.note || peers.some((peer) => peer.projectId === thread?.projectId))
      );
    },
    get warning() {
      return scope ? warning : "";
    },
    get matches() {
      return scope ? matches : [];
    },
    get busy() {
      return comparison.busy;
    },
    get offline() {
      return offline;
    },
    get note() {
      if (offline) return "Reconnect this computer to compare changes.";

      if (comparison.note) return comparison.note;

      if (warning) return "";

      if (comparison.busy) return "Comparing threads…";

      return comparison.snapshot ? "No overlapping files found" : "";
    },
    refresh: comparison.refresh,
  };
}
