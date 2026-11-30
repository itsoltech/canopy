import { useEffect, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import type { useAppearance } from "../../state/appearance";
import type { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import type { MobileComposerState } from "../drafts/store";
import { defaultProject, defaultWorkspace } from "./placement";

/** Resolve the initial placement once, then keep it while the overview and defaults are refreshed. */
export function useThreadPlacement({
  overview,
  settings,
  persistent,
  online,
  initialLoading,
}: {
  overview: ReturnType<typeof useOverview>;
  settings: ReturnType<typeof useAppearance>;
  persistent: MobileComposerState | undefined;
  online: (workerId: string) => boolean;
  initialLoading: boolean;
}) {
  const { lastThreadProjectId, rememberThreadProject } = useSession();
  const params = useLocalSearchParams<{ project?: string; workspace?: string }>();
  const [picks, setPicks] = useState<{ projectId?: string; workspaceId?: string }>({});
  const pending = persistent?.pendingCreate;
  const userDefaults = settings.user?.threadDefaults;
  const { projectChoices: projects, threads } = overview;

  const projectId = pending?.projectId ?? picks.projectId ?? params.project;

  const project = projectId
    ? projects.find((p) => p.projectIds.includes(projectId))
    : initialLoading
      ? undefined
      : defaultProject(projects, threads, userDefaults?.workspaceId ?? "", lastThreadProjectId);

  const defaults = effectiveThreadDefaults(userDefaults, project ? settings.projectDefaults(project.id) : undefined);

  const workspaceId = pending?.workspaceId ?? picks.workspaceId ?? (picks.projectId ? undefined : params.workspace);

  const workspace = workspaceId
    ? project?.workspaces.find((w) => w.id === workspaceId)
    : project && !pending && !initialLoading
      ? defaultWorkspace(project, threads, defaults.workspaceId, online)
      : undefined;

  const resolvedProjectId = projectId ?? project?.id;
  const resolvedWorkspaceId = workspace?.id;

  useEffect(() => {
    if (initialLoading || pending || !resolvedProjectId) return;

    if (picks.projectId && (picks.workspaceId || !resolvedWorkspaceId)) return;
    setPicks({ projectId: resolvedProjectId, workspaceId: workspaceId ?? resolvedWorkspaceId });
  }, [initialLoading, pending, picks, resolvedProjectId, resolvedWorkspaceId, workspaceId]);

  return {
    project,
    workspace,
    defaults,
    pickProject(projectId: string) {
      if (persistent?.locked) return;
      setPicks({ projectId, workspaceId: project?.projectIds.includes(projectId) ? workspace?.id : undefined });
      rememberThreadProject(projectId);
    },
    pickWorkspace(workspaceId: string) {
      if (!persistent?.locked) setPicks({ projectId: resolvedProjectId, workspaceId });
    },
  };
}
