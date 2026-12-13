import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ui } from "@canopy/contracts";
import type { DailyPlan } from "@canopy/client-state/today-plan";
import { awayReason, formatPresenceTime } from "@canopy/domain/computer-presence";
import { nodeRef, splitId } from "@canopy/domain/computers";
import { retain, sameItems } from "@canopy/domain/same-items";
import { useOverview } from "../../state/overview";
import { useOverviewThreadStore } from "../../state/overview-threads";
import { useSession } from "../../state/session";

function useArchivedThreads(ids: string[]) {
  const { active, online, client } = useSession();
  const [attempt, setAttempt] = useState(0);
  const api = active && online ? client?.api : undefined;
  const request = useMemo(() => ({ api, ids, attempt }), [api, ids, attempt]);
  const [result, setResult] = useState<{ request: typeof request; rows: Map<string, ui.Thread> }>();

  // Only an open plan needs these missing titles. Serialize lookups and discard
  // results as soon as the pairing, connection or set of missing threads changes.
  useEffect(() => {
    const { api, ids } = request;

    if (!api || !ids.length) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function read() {
      const rows = new Map<string, ui.Thread>();

      for (const threadId of ids) {
        const response = await api?.getThread({ threadId }, { signal, timeoutMs: 12000 }).catch(() => undefined);

        if (signal.aborted) return;
        const thread = response?.thread;

        if (thread?.id === threadId && !thread.deletedAt && thread.status === "archived") rows.set(threadId, thread);
      }

      setResult({ request, rows });
    }

    void read();

    return () => controller.abort();
  }, [request]);

  const rows = result?.request === request ? result.rows : undefined;

  return {
    rows,
    loading: !!api && !!ids.length && !rows,
    retry: api ? () => setAttempt((value) => value + 1) : undefined,
  };
}

export function usePlanThreads(plan: DailyPlan) {
  const threads = useOverviewThreadStore();
  const { computers, loaded } = useOverview();

  const snapshot = useMemo(() => {
    const keep = retain<(ui.Thread | null)[]>(sameItems);

    return () => keep(plan.entries.map(({ id }) => threads.thread(id) ?? null));
  }, [threads, plan]);

  const live = useSyncExternalStore(threads.subscribe, snapshot);
  const keepIds = useMemo(() => retain<string[]>(sameItems), []);

  const entries = plan.entries.map((entry, index) => {
    const thread = live[index];
    const node = splitId(entry.id).node ?? thread?.nodeId;
    const computer = node ? computers.find((row) => row.nodeId === node || nodeRef(row.nodeId) === node) : undefined;
    const away = node ? awayReason(computer, formatPresenceTime) : undefined;

    return { entry, thread, away };
  });

  const ids = keepIds(
    loaded
      ? entries
          .filter((item) => !item.thread && !item.away)
          .map((item) => item.entry.id)
          .sort()
      : [],
  );

  const archived = useArchivedThreads(ids);

  const rows = entries.map(({ entry, thread: current, away }) => {
    const thread = away || current?.deletedAt ? undefined : (current ?? archived.rows?.get(entry.id));
    const status = thread?.status === "archived" || thread?.archivedAt ? "Archived" : away;

    return { entry, thread, status, loading: !current && !away && archived.loading };
  });

  return { rows, retry: archived.retry, retrying: archived.loading, loaded };
}
