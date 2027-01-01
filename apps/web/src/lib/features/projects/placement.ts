import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { ui } from "@canopy/contracts";
import type { ProjectChoice } from "@canopy/domain/projects";

/**
 * Where a new thread runs: a project, then one of its workspaces (a directory on a worker the project
 * lives on). The new-thread composer picks both separately; these are its starting values.
 */

/** Explicit resume only. A plain New thread still follows the owner's configured defaults. */
export const resumeNewThread = "/threads/new?resume=1";

/** Main threads you started, newest first: what you used last. */
function recentThreads(threads: Iterable<ui.Thread>): ui.Thread[] {
  const created = (t: ui.Thread) => (t.createdAt ? timestampMs(t.createdAt) : 0);

  return [...threads].filter((t) => !t.parentThreadId && !t.spawnedByAgent).sort((a, b) => created(b) - created(a));
}

export function projectForWorkspace(projects: readonly ProjectChoice[], workspaceId: string | undefined) {
  if (workspaceId)
    return projects.find((project) => project.workspaces.some((workspace) => workspace.id === workspaceId));

  return undefined;
}

/**
 * Project of a new thread: the requested one (`?project=`), the project of your default workspace, the
 * project you last started a thread in, No project, then a project on a worker or the first project.
 */
export function defaultProject(input: {
  projects: readonly ProjectChoice[];
  threads: Iterable<ui.Thread>;
  requested?: string | undefined;
  /** Your default workspace (Settings → Threads). */
  defaultWorkspaceId?: string | undefined;
}): ProjectChoice | undefined {
  const { projects, requested, defaultWorkspaceId } = input;
  const byId = (id: string | undefined) => (id ? projects.find((p) => p.projectIds.includes(id)) : undefined);

  return (
    byId(requested) ??
    projectForWorkspace(projects, defaultWorkspaceId) ??
    recentThreads(input.threads)
      .map((t) => byId(t.projectId))
      .find((p) => p !== undefined) ??
    projects.find((p) => p.kind === "scratch") ??
    projects.find((p) => p.workspaces.length > 0) ??
    projects[0]
  );
}

/**
 * Workspace of a new thread in a project: the default workspace (the project's over yours) when it is
 * the project's, the one you last started a thread in, the only one, the first on an online worker, the
 * first. Undefined when the project lives on no worker.
 */
export function defaultWorkspace(input: {
  project: ui.Project;
  threads: Iterable<ui.Thread>;
  /** Effective default workspace (the project's defaults over yours). */
  defaultWorkspaceId?: string | undefined;
  online: (workerId: string) => boolean;
}): ui.Workspace | undefined {
  const { project, defaultWorkspaceId, online } = input;
  const byId = (id: string | undefined) => (id ? project.workspaces.find((w) => w.id === id) : undefined);

  return (
    byId(defaultWorkspaceId) ??
    recentThreads(input.threads)
      .filter((t) => project.workspaces.some((w) => w.id === t.workspaceId))
      .map((t) => byId(t.workspaceId))
      .find((w) => w !== undefined) ??
    project.workspaces.find((w) => online(w.workerId)) ??
    project.workspaces[0]
  );
}

/** Match the checkout path too, since a workspace can change directories in place. */
export function observedCheckoutHead(workspace: ui.Workspace, threads: readonly ui.Thread[]): ui.GitHead | undefined {
  return recentThreads(threads).find(
    (t) =>
      t.workspaceId === workspace.id &&
      t.workerId === workspace.workerId &&
      t.cwd === workspace.rootPath &&
      !t.deletedAt &&
      !t.worktree &&
      t.checkoutHead,
  )?.checkoutHead;
}

/** A project's workspaces grouped by worker, in the order of the workers' first workspace. */
export function workspacesByWorker(project: ui.Project): { workerId: string; workspaces: ui.Workspace[] }[] {
  const groups = new Map<string, ui.Workspace[]>();

  for (const ws of project.workspaces) groups.set(ws.workerId, [...(groups.get(ws.workerId) ?? []), ws]);

  return [...groups].map(([workerId, workspaces]) => ({ workerId, workspaces }));
}

/** Last segment of a worker path (`/home/me/app` → `app`, `C:\code\app` → `app`). */
export const baseName = (path: string): string =>
  path
    .replace(/[/\\]+$/, "")
    .split(/[/\\]/)
    .at(-1) || path;
