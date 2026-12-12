import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { usePathname } from "expo-router";
import type { ui } from "@canopy/contracts";
import { ThreadWarmer } from "@canopy/client-state/thread-warmer";
import { threadWarmSet } from "@canopy/client-state/thread-warm-set";
import { sidebarThreads } from "@canopy/client-state/sidebar-threads";
import { expandProjectIds, projectChoices } from "@canopy/domain/projects";
import { useSession } from "./session";
import { useAppearance } from "./appearance";
import { useOverviewEvents, useOverviewHeadSelection } from "./overview-bus";
import { useOverviewThreadStore } from "./overview-threads";
import { useLowPowerMode } from "./low-power";
import { mobileMeasurements } from "../features/settings/client-diagnostics";
import { whileForeground } from "./foreground-work";

const limits = { recent: 10, count: 16, intervalMs: 5000, retryMs: 30_000 };

/** Group changes to background candidates. Navigation still reads the latest selection immediately. */
function useWarmCandidates(enabled: boolean) {
  const store = useOverviewThreadStore();

  const subscribe = useCallback(
    (notify: () => void) => {
      if (!enabled) return () => {};

      let current = store.snapshot();
      let timer: ReturnType<typeof setTimeout> | undefined;

      const unsubscribe = store.subscribe(() => {
        if (current === store.snapshot() || timer !== undefined) return;
        timer = setTimeout(() => {
          timer = undefined;
          current = store.snapshot();
          notify();
        }, 500);
      });

      return () => {
        unsubscribe();
        clearTimeout(timer);
      };
    },
    [store, enabled],
  );

  return useSyncExternalStore(subscribe, store.snapshot);
}

/** Creates the pairing's ThreadWarmer instance without subscribing OverviewSession to threads or pathname. */
export function useThreadWarmerInstance() {
  const { client, threadCache } = useSession();

  return useMemo(
    () =>
      client && threadCache
        ? new ThreadWarmer(
            threadCache.warming,
            (threadId, syncCursor, signal) =>
              client.api.watchThread(
                { threadId, syncCursor, sequence: true, background: true, pageSize: 24 },
                { signal },
              ),
            { ...limits, requested: () => mobileMeasurements.record(14, 1) },
          )
        : undefined,
    [client, threadCache],
  );
}

/**
 * Pairing lifetime, one job, persistent sequence checkpoints, no inactive/background network work.
 * Mounted as a leaf sibling inside OverviewSession so thread/route updates never re-render OverviewSession.
 */
export function ThreadWarmingController({
  warming,
  projects,
  live,
  query,
}: {
  warming: ThreadWarmer | undefined;
  projects: ui.Project[];
  live: boolean;
  query: string;
}) {
  const { threadCache, active, online } = useSession();
  const { sidebar, threadsEnabled } = useAppearance();
  const threads = useWarmCandidates(threadsEnabled);
  const setHeadIds = useOverviewHeadSelection();
  const lowPower = useLowPowerMode();
  const pathname = usePathname();

  const ids = useMemo(() => {
    if (!threadsEnabled) return [];
    const choices = projectChoices(projects.filter((project) => !project.archivedAt));
    const settings = { ...sidebar, projectIds: expandProjectIds(sidebar.projectIds, choices) };
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));

    const visible = sidebarThreads(threads, settings, query, (id) => projectNames.get(id) ?? "").roots;

    return threadWarmSet(
      threads,
      sidebar.pinnedThreadIds,
      visible.map((thread) => thread.id),
      limits,
    );
  }, [threads, projects, sidebar, query, threadsEnabled]);

  const open = threadsEnabled && pathname.startsWith("/thread/") ? decodeURIComponent(pathname.slice(8)) : "";
  const selection = [...new Set([open, ...ids])].filter(Boolean).slice(0, 32).sort().join(",");
  const priority = ids.join(",");

  useEffect(() => {
    setHeadIds(selection);

    return () => setHeadIds("");
  }, [selection, setHeadIds]);
  useEffect(() => {
    warming?.select(priority ? priority.split(",") : []);
  }, [warming, priority]);
  useEffect(() => {
    warming?.activate(open);
  }, [warming, open]);
  useEffect(() => {
    warming?.enable(threadsEnabled && active && online && live && !lowPower && AppState.currentState === "active");
  }, [warming, active, online, live, lowPower, threadsEnabled]);
  useEffect(() => {
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") warming?.enable(false);
    });

    const stop = whileForeground(AppState, () => {
      const timer = setInterval(() => {
        if (threadCache) mobileMeasurements.record(15, threadCache.usage.bytes);
      }, 60_000);

      return () => clearInterval(timer);
    });

    return () => {
      app.remove();
      stop();
      warming?.close();
    };
  }, [warming, threadCache]);
  useOverviewEvents((update) => {
    if (update.change.case === "threadHeads") warming?.heads(update.change.value.heads);
  });

  return null;
}
