import { fileAccess as describeFiles } from "@canopy/client-state/discovery/composer-access";
import type { Provider, ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { acpFullAccessConfirmation } from "@canopy/ui/acp-agent";
import type { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";
import { savedFullAutoDescription, type PermissionDisplayMode } from "../labels.ts";

export type AccessTarget =
  | { thread: ui.Thread }
  | { project: ui.Project; workspace: ui.Workspace; place: WorkspaceDraft };

/** Project choices can group several computers by Git origin. Only the selected workspace determines access. */
export function accessLocation(target: AccessTarget) {
  if ("thread" in target) {
    const { thread } = target;

    return {
      projectId: thread.projectId,
      workerId: thread.workerId,
      linked: Boolean(thread.nodeId || splitId(thread.id).node || splitId(thread.workerId).node),
      directory: thread.cwd || thread.worktree?.path,
    };
  }

  const { workspace, place, project } = target;
  const choice = place.choice;

  return {
    projectId: workspace.homeProjectId || workspace.projectId,
    workerId: workspace.workerId,
    linked: Boolean(splitId(workspace.id).node || splitId(workspace.workerId).node),
    directory:
      project.kind === "scratch"
        ? undefined
        : choice?.kind === "existing"
          ? choice.worktree.path
          : choice?.kind === "checkout"
            ? workspace.rootPath
            : undefined,
  };
}

export { toolAccess } from "@canopy/client-state/discovery/composer-access";

export function fileAccess(mode: PermissionDisplayMode, provider: Provider, os: string | undefined) {
  return describeFiles(mode, provider, os, acpFullAccessConfirmation, savedFullAutoDescription);
}
