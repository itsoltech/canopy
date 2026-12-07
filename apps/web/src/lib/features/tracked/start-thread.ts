import type { moduleLists } from "@canopy/contracts";

/** A workspace a tracked item can start a thread in. */
export interface ThreadPlace {
  projectId: string;
  workspaceId: string;
  /** The project's name, then the workspace's when the project has more than one place here. */
  label: string;
}

/** The workspaces of an item, once each, by project then workspace name. */
export function threadPlaces(workspaces: readonly moduleLists.ModuleWorkspace[]): ThreadPlace[] {
  const unique = new Map<string, moduleLists.ModuleWorkspace>();

  for (const workspace of workspaces) {
    if (workspace.projectId && workspace.workspaceId) unique.set(workspace.workspaceId, workspace);
  }

  const places = [...unique.values()].sort(
    (a, b) =>
      a.projectLabel.localeCompare(b.projectLabel) ||
      a.workspaceLabel.localeCompare(b.workspaceLabel) ||
      (a.workspaceId < b.workspaceId ? -1 : 1),
  );

  const perProject = new Map<string, number>();

  for (const place of places) perProject.set(place.projectId, (perProject.get(place.projectId) ?? 0) + 1);

  return places.map((place) => ({
    projectId: place.projectId,
    workspaceId: place.workspaceId,
    label:
      (perProject.get(place.projectId) ?? 0) > 1 && place.workspaceLabel
        ? `${place.projectLabel || "Project"} · ${place.workspaceLabel}`
        : place.projectLabel || place.workspaceLabel || "Project",
  }));
}

/** The new-thread page, placed in a workspace when one is given. */
export function newThreadHref(place?: Pick<ThreadPlace, "projectId" | "workspaceId">): string {
  if (!place) return "/threads/new";
  const query = new URLSearchParams({ project: place.projectId, workspace: place.workspaceId });

  return `/threads/new?${query}`;
}
