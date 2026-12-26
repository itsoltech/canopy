import { useCallback, useEffect, useMemo, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { useGlobalSearchParams, usePathname } from "expo-router";
import { ui } from "@canopy/contracts";
import { expandProjectIds } from "@canopy/domain/projects";
import { sidebarThreads } from "@canopy/client-state/sidebar-threads";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useVisibleOverviewThreads } from "../../state/overview-threads";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { projectAwayReason } from "@canopy/client-state/linked-snapshot";
import { useDevicePreferences } from "../settings/device-preferences";

export function useSidebarThreads(query: string) {
  const threads = useVisibleOverviewThreads();
  const { projectChoices: choices, workers, computers, setWarmQuery } = useOverview();
  const { sidebar, updateSidebar } = useAppearance();
  const { client } = useSession();

  const {
    view: { threadSortMode: sortMode, includeAutoresearch },
  } = useDevicePreferences();

  const params = useGlobalSearchParams<{ id?: string }>();
  const pathname = usePathname();
  const { wide } = useLayout();
  // Only the side-by-side list reveals the open thread's tree.
  const id = wide && pathname.startsWith("/thread/") ? params.id : undefined;
  const [fetchedCurrent, setFetchedCurrent] = useState<ui.Thread>();
  const { groupByProject, pinnedThreadIds, projectIds, projectOrder, workingSection } = sidebar;

  const settings = useMemo(
    () =>
      create(ui.SidebarSettingsSchema, {
        groupByProject,
        pinnedThreadIds,
        projectIds: expandProjectIds(projectIds, choices),
        projectOrder,
        workingSection,
      }),
    [choices, groupByProject, pinnedThreadIds, projectIds, projectOrder, workingSection],
  );

  const projectName = useCallback(
    (id: string) => {
      const choice = choices.find((p) => p.projectIds.includes(id));

      return choice ? [choice.name, ...choice.aliases].join(" ") : "";
    },
    [choices],
  );

  const filtered = useMemo(
    () => sidebarThreads(threads, { ...settings, includeAutoresearch }, query, projectName, sortMode),
    [threads, settings, query, projectName, sortMode, includeAutoresearch],
  );

  const listed = id ? threads.find((t) => t.id === id) : undefined;
  const missingId = listed ? undefined : id;
  const current = listed ?? (fetchedCurrent?.id === id ? fetchedCurrent : undefined);

  useEffect(() => {
    const timer = setTimeout(() => setWarmQuery(query), 500);

    return () => clearTimeout(timer);
  }, [query, setWarmQuery]);

  useEffect(() => {
    let active = true;

    if (client && missingId)
      void client.api.getThread({ threadId: missingId }).then(
        (r) => {
          if (active) setFetchedCurrent(r.thread);
        },
        () => undefined,
      );

    return () => {
      active = false;
    };
  }, [client, missingId]);

  const projectAway = useCallback(
    (project: ui.Project) => projectAwayReason(project, workers, computers),
    [workers, computers],
  );

  const setProjectId = useCallback(
    (projectId: string) => updateSidebar({ projectIds: projectId ? [projectId] : [] }),
    [updateSidebar],
  );

  return useMemo(
    () => ({
      query,
      threads,
      activeThreadId: id,
      current,
      choices,
      projectAway,
      settings,
      sortMode,
      filtered,
      projectName,
      setProjectId,
    }),
    [query, threads, id, current, choices, projectAway, settings, sortMode, filtered, projectName, setProjectId],
  );
}
