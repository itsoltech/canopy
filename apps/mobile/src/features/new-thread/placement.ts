import { timestampMs } from "@bufbuild/protobuf/wkt";
import { Provider, type ui } from "@canopy/contracts";
import type { ProjectChoice } from "@canopy/domain/projects";

/**
 * Starting values of a new thread, as on the web (apps/web features/projects/placement.ts and
 * settings/thread-defaults.ts): the project's defaults over yours, then what you used last.
 */

export const modelFor = (defaults: ui.ThreadDefaults, provider: Provider) =>
  defaults.models.find((m) => m.provider === provider)?.model ?? "";

/** Main threads you started, newest first. */
const recent = (threads: ui.Thread[]) =>
  threads
    .filter((t) => !t.parentThreadId && !t.spawnedByAgent && !t.deletedAt)
    .sort((a, b) => (b.createdAt ? timestampMs(b.createdAt) : 0) - (a.createdAt ? timestampMs(a.createdAt) : 0));

/** The configured project, the remembered project or the one you last used, then a fallback. */
export function defaultProject(
  projects: ProjectChoice[],
  threads: ui.Thread[],
  defaultWorkspaceId: string,
  lastProjectId: string | undefined,
) {
  return (
    (defaultWorkspaceId ? projects.find((p) => p.workspaces.some((w) => w.id === defaultWorkspaceId)) : undefined) ??
    projects.find((p) => lastProjectId && p.projectIds.includes(lastProjectId)) ??
    recent(threads)
      .map((t) => projects.find((p) => p.projectIds.includes(t.projectId)))
      .find((p) => p !== undefined) ??
    projects.find((p) => p.kind === "scratch") ??
    projects.find((p) => p.workspaces.length > 0) ??
    projects[0]
  );
}

/** The default workspace when it is the project's, the one you last used, the first on an online worker. */
export function defaultWorkspace(
  project: ui.Project,
  threads: ui.Thread[],
  defaultWorkspaceId: string,
  online: (workerId: string) => boolean,
) {
  const byId = (id: string) => project.workspaces.find((w) => w.id === id);

  return (
    byId(defaultWorkspaceId) ??
    recent(threads)
      .map((t) => byId(t.workspaceId))
      .find((w) => w !== undefined) ??
    project.workspaces.find((w) => online(w.workerId)) ??
    project.workspaces[0]
  );
}
