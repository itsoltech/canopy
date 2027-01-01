import { useState } from "react";
import type { DraftOrigin } from "./useDraftRoute";
import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import type { ProjectChoice } from "@canopy/domain/projects";
import type { useAppearance } from "../../state/appearance";
import type { ui } from "@canopy/contracts";
import type { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import type { MobileComposerState } from "../drafts/store";
import { defaultProject, defaultWorkspace } from "./placement";

type Preferences = { workspaceId?: string; projectId?: string };

type Picks = { projectId?: string; workspaceId?: string; waiting?: Preferences };

function projectWithWorkspace(projects: readonly ProjectChoice[], workspaceId: string | undefined) {
  return workspaceId ? projects.find((p) => p.workspaces.some((w) => w.id === workspaceId)) : undefined;
}

/** Resolve the initial placement once, then keep it while the overview and defaults are refreshed. */
export function useThreadPlacement({
  overview,
  threads,
  settings,
  persistent,
  online,
  initialLoading,
  hasInput,
  origin,
}: {
  origin: DraftOrigin;
  overview: ReturnType<typeof useOverview>;
  threads: ui.Thread[];
  settings: ReturnType<typeof useAppearance>;
  persistent: MobileComposerState | undefined;
  online: (workerId: string) => boolean;
  initialLoading: boolean;
  hasInput: boolean;
}) {
  const { lastThreadProjectId, rememberThreadProject } = useSession();
  const [manual, setManual] = useState(false);
  const [picks, setPicks] = useState<Picks>({});
  const pending = persistent?.pendingCreate;
  const userDefaults = settings.user?.threadDefaults;
  const { projectChoices: projects } = overview;
  const configuredWorkspaceId = userDefaults?.workspaceId || undefined;

  const waiting = hasInput ? undefined : picks.waiting;
  const lateWorkspace = projectWithWorkspace(projects, waiting?.workspaceId);

  const lateProject =
    lateWorkspace ?? projects.find((p) => waiting?.projectId && p.projectIds.includes(waiting.projectId));

  const projectId = pending?.projectId ?? lateProject?.id ?? picks.projectId ?? origin.projectId;

  const project = projectId
    ? projects.find((p) => p.projectIds.includes(projectId))
    : initialLoading || origin.chooseProject
      ? undefined
      : origin.workspaceId
        ? projectWithWorkspace(projects, origin.workspaceId)
        : defaultProject(projects, threads, configuredWorkspaceId ?? "", lastThreadProjectId);

  const defaults = effectiveThreadDefaults(userDefaults, project ? settings.projectDefaults(project.id) : undefined);

  const pinnedWorkspaceId =
    !lateProject || lateProject.projectIds.includes(picks.projectId ?? "") ? picks.workspaceId : undefined;

  const workspaceId =
    pending?.workspaceId ??
    (lateWorkspace ? waiting?.workspaceId : pinnedWorkspaceId) ??
    (picks.projectId ? undefined : origin.workspaceId);

  const workspace = workspaceId
    ? project?.workspaces.find(
        (w) =>
          w.id === workspaceId &&
          (pending ||
            manual ||
            !origin.saved ||
            (w.workerId === origin.saved.workerId && w.projectId === origin.saved.projectId)),
      )
    : project && !pending && !initialLoading
      ? defaultWorkspace(project, threads, defaults.workspaceId, online)
      : undefined;

  const resolvedProjectId = projectId ?? project?.id;
  const resolvedWorkspaceId = workspaceId ?? workspace?.id;

  if (!initialLoading && !pending && resolvedProjectId) {
    if (!picks.projectId) {
      const isDefault = !hasInput && !origin.projectId && !origin.workspaceId;
      setPicks({
        projectId: resolvedProjectId,
        workspaceId: resolvedWorkspaceId,
        waiting: isDefault ? missingPreferences(projects, configuredWorkspaceId, lastThreadProjectId) : undefined,
      });
    } else if (lateProject || picks.workspaceId !== resolvedWorkspaceId || waiting !== picks.waiting) {
      setPicks({
        projectId: resolvedProjectId,
        workspaceId: resolvedWorkspaceId,
        waiting: lateWorkspace ? undefined : lateProject ? { workspaceId: waiting?.workspaceId } : waiting,
      });
    }
  }

  return {
    project,
    workspace,
    defaults,
    manual,
    holdPlacement: () => {
      setManual(true);
      setPicks((current) => (current.waiting ? { ...current, waiting: undefined } : current));
    },
    pickProject(projectId: string) {
      if (persistent?.locked) return;
      setManual(true);
      setPicks({ projectId, workspaceId: project?.projectIds.includes(projectId) ? workspace?.id : undefined });
      rememberThreadProject(projectId);
    },
    pickWorkspace(workspaceId: string) {
      if (persistent?.locked) return;
      setManual(true);
      setPicks({ projectId: resolvedProjectId, workspaceId });
    },
  };
}

/** Only the preferences that were missing at opening can displace an untouched fallback. */
function missingPreferences(
  projects: readonly ProjectChoice[],
  workspaceId: string | undefined,
  projectId: string | undefined,
): Preferences | undefined {
  if (projectWithWorkspace(projects, workspaceId)) return undefined;
  const waitingForProject = projectId && !projects.some((p) => p.projectIds.includes(projectId));

  return workspaceId || waitingForProject
    ? { workspaceId, projectId: waitingForProject ? projectId : undefined }
    : undefined;
}
