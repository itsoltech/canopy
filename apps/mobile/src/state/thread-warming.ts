import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { usePathname } from "expo-router";
import type { ui } from "@canopy/contracts";
import { MobileThreadWarmer, listLimits } from "./mobile-thread-warmer";
import { threadWarmSet } from "@canopy/client-state/thread-warm-set";
import { sidebarThreads } from "@canopy/client-state/sidebar-threads";
import { expandProjectIds, projectChoices } from "@canopy/domain/projects";
import { useSession } from "./session";
import { useAppearance } from "./appearance";
import { useDevicePreferences } from "../features/settings/device-preferences";
import { useOverviewEvents, useOverviewHeadSelection } from "./overview-bus";
import { useOverviewThreadStore } from "./overview-threads";
import { useLowPowerMode } from "./low-power";
import { mobileMeasurements } from "../features/settings/client-diagnostics";
import { whileForeground } from "./foreground-work";

function idle(task: () => void) {
  const handle = requestIdleCallback(task);

  return () => cancelIdleCallback(handle);
}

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
        ? new MobileThreadWarmer(
            threadCache,
            (threadId, syncCursor, signal) =>
              client.api.watchThread(
                { threadId, syncCursor, sequence: true, background: true, pageSize: 8 },
                { signal },
              ),
            idle,
            () => mobileMeasurements.record(14, 1),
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
  warming: MobileThreadWarmer | undefined;
  projects: ui.Project[];
  live: boolean;
  query: string;
}) {
  const { threadCache, active, online } = useSession();
  const { sidebar, threadsEnabled } = useAppearance();
  const { includeAutoresearch } = useDevicePreferences().view;
  const { select, legacy } = useOverviewHeadSelection();
  const lowPower = useLowPowerMode();
  const pathname = usePathname();
  const store = useOverviewThreadStore();
  const browsing = threadsEnabled && pathname === "/" && !lowPower;
  const threads = useWarmCandidates(browsing);

  const ids = useMemo(() => {
    if (!browsing) return [];
    const choices = projectChoices(projects.filter((project) => !project.archivedAt));
    const settings = { ...sidebar, projectIds: expandProjectIds(sidebar.projectIds, choices), includeAutoresearch };
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));

    const filtered = sidebarThreads(threads, settings, query, (id) => projectNames.get(id) ?? "");

    return threadWarmSet(
      [...filtered.byId.values()],
      sidebar.pinnedThreadIds,
      filtered.roots.map((thread) => thread.id),
      listLimits,
    );
  }, [threads, projects, sidebar, query, browsing, includeAutoresearch]);

  const open = threadsEnabled && pathname.startsWith("/thread/") ? decodeURIComponent(pathname.slice(8)) : "";
  const priority = ids.join(",");
  // Older gateways would restart the entire overview on every change of peers.
  const reading = Boolean(open) && !lowPower && !legacy;
  const permitted = (browsing || reading) && active && online && live;

  useEffect(() => {
    if (!warming) select(open);
    const stop = warming?.route(open, priority ? priority.split(",") : [], reading ? store : undefined, select);

    return () => {
      stop?.();
      select("");
    };
  }, [warming, priority, open, reading, store, select]);

  useEffect(() => {
    if (!warming || !permitted) return;

    return whileForeground(AppState, () => {
      warming.allow(true);

      return () => warming.allow(false);
    });
  }, [warming, permitted]);

  useEffect(() => {
    const stop = whileForeground(AppState, () => {
      const timer = setInterval(() => {
        if (threadCache) mobileMeasurements.record(15, threadCache.usage.bytes);
      }, 60_000);

      return () => clearInterval(timer);
    });

    return () => {
      stop();
      warming?.close();
    };
  }, [warming, threadCache]);
  useOverviewEvents((update) => {
    if (update.change.case === "threadHeads") warming?.heads(update.change.value.heads);
  });

  return null;
}
