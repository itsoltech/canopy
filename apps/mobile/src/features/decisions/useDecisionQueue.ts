import { useEffect, useMemo, useReducer, useState, useSyncExternalStore } from "react";
import type { bots, ui } from "@canopy/contracts";
import { sharesThreads } from "@canopy/domain/computer-presence";
import { nodeRef, REMOTE_BOTS } from "@canopy/domain/computers";
import { retain, sameItems } from "@canopy/domain/same-items";
import { isSide } from "@canopy/domain/thread-tree";
import { useAppearance } from "../../state/appearance";
import { useBotList } from "../../state/bot-list";
import { useOverview } from "../../state/overview";
import { useOverviewThreads, useOverviewThreadStore } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { compareDecisions, type Client, type Decision, type Source } from "./decision";
import { DecisionReads } from "./decision-reads";

function sourcesFor(
  threads: ui.Thread[],
  list: bots.ListBotsResponse | undefined,
  computers: ui.LinkedComputer[],
  projects: ui.Project[],
  lookup: (id: string) => ui.Thread | undefined,
) {
  const sources: Source[] = [];

  const homes = new Map<string, ui.LinkedComputer>();

  for (const home of computers) {
    if (home.unavailableReason || !sharesThreads(home)) continue;
    homes.set(home.nodeId, home);
    homes.set(nodeRef(home.nodeId), home);
  }

  for (const thread of threads) {
    if (
      thread.deletedAt ||
      thread.archivedAt ||
      thread.worktree?.removedAt ||
      thread.rewindPending ||
      thread.status === "archived" ||
      thread.status === "failed" ||
      !(thread.hasPendingRequests ?? thread.pendingInteractions > 0)
    )
      continue;
    const project = projects.find((p) => p.id === thread.projectId);
    const parent = thread.parentThreadId && lookup(thread.parentThreadId)?.title;

    sources.push({
      key: `thread:${thread.id}`,
      kind: "thread",
      id: thread.id,
      name: thread.title || "New thread",
      origin: [isSide(thread) ? "Side thread" : "Thread", project?.name, parent].filter(Boolean).join(" · "),
      revision: `${thread.pendingInteractions}:${thread.noticeInteractionCount}:${thread.noticeInteractionId}`,
      available: !thread.nodeId || homes.has(thread.nodeId),
    });
  }

  if (!list) return sources;

  const stale = new Set(
    [...list.unavailableComputers, ...list.refreshingComputers].map((home) => nodeRef(home.nodeId)),
  );

  for (const bot of list.bots) {
    const card = bot.pendingApproval;

    // Projected thread approvals are already covered by the thread's own snapshot.
    if (bot.archived || card?.status !== "pending" || card.threadId) continue;
    sources.push({
      key: `bot:${bot.id}`,
      kind: "bot",
      id: bot.id,
      name: bot.configuration?.name || "Bot",
      origin: "Bot",
      revision: card.id,
      available:
        !bot.nodeId || (!stale.has(nodeRef(bot.nodeId)) && !!homes.get(bot.nodeId)?.capabilities.includes(REMOTE_BOTS)),
    });
  }

  return sources;
}

function sameSource(a: Source, b: Source) {
  return (
    a.key === b.key &&
    a.revision === b.revision &&
    a.available === b.available &&
    a.name === b.name &&
    a.origin === b.origin
  );
}

/** Wake the list at the next deadline, leaving per-second countdowns to the visible labels. */
function useOpenDecisions(rows: Decision[], settled: Set<string>) {
  const [revision, tick] = useReducer((n: number) => n + 1, 0);

  const open = useMemo(() => {
    const now = Date.now();

    return rows.filter((d) => !settled.has(d.key) && (d.expiresAt === undefined || d.expiresAt > now));
  }, [rows, settled, revision]);

  useEffect(() => {
    const deadline = open.reduce((first, d) => Math.min(first, d.expiresAt ?? Infinity), Infinity);

    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(tick, Math.min(2147483647, Math.max(0, deadline - Date.now())));

    return () => clearTimeout(timer);
  }, [open]);

  return open;
}

export function useDecisionQueue(client: Client) {
  const { active, online, expired } = useSession();
  const { botsEnabled, threadsEnabled, modulesReady } = useAppearance();
  const { loaded, stream, projects, computers } = useOverview();
  const threads = useOverviewThreads();
  const { thread } = useOverviewThreadStore();
  const bots = useBotList();
  const live = active && online && stream.connection === "live" && loaded && modulesReady;
  const list = botsEnabled && !bots.error && !bots.stale ? bots.data : undefined;
  const [keep] = useState(() => retain<Source[]>((a, b) => sameItems(a, b, sameSource)));

  const sources = useMemo(
    () => keep(live ? sourcesFor(threadsEnabled ? threads : [], list, computers, projects, thread) : []),
    [live, threadsEnabled, threads, list, computers, projects, thread, keep],
  );

  const reads = useMemo(() => new DecisionReads(client, expired), [client, expired]);
  const results = useSyncExternalStore(reads.subscribe, reads.snapshot);
  useEffect(() => reads.update(sources), [reads, sources]);
  useEffect(() => () => reads.update([]), [reads]);

  const [settled, setSettled] = useState(() => new Set<string>());

  const rows = useMemo(
    () =>
      sources
        .flatMap((source) => {
          const result = results.get(source.key);

          return source.available && Array.isArray(result) ? result : [];
        })
        .sort(compareDecisions),
    [sources, results],
  );

  const decisions = useOpenDecisions(rows, settled);
  const failed = sources.filter((s) => !s.available || results.get(s.key) === "failed");

  const unavailable =
    !online ||
    (!live && stream.connection !== "connecting" && stream.connection !== "syncing" && stream.connection !== "live") ||
    (botsEnabled && !!bots.error);

  const loading =
    (!live && !unavailable) ||
    (live && botsEnabled && !list && !bots.error) ||
    sources.some((s) => s.available && !results.has(s.key));

  return {
    decisions,
    failed,
    unavailable,
    loading,
    canOpen(source: Source) {
      if (!live) return false;

      if (source.kind === "thread") {
        const row = thread(source.id);

        return threadsEnabled && row && !row.deletedAt && !row.archivedAt;
      }

      return list?.bots.some((bot) => !bot.archived && bot.id === source.id);
    },
    refresh() {
      if (!live) stream.retry();
      else reads.refresh();

      if (live && botsEnabled) void bots.reload().catch(() => {});
    },
    refreshSource(source: Source) {
      reads.refresh(source.key);
    },
    settle(decision: Decision) {
      // Ignore late reads started before this reply.
      setSettled((previous) => new Set(previous).add(decision.key));
      reads.refresh(decision.source.key);
    },
  };
}

export type DecisionQueue = ReturnType<typeof useDecisionQueue>;
