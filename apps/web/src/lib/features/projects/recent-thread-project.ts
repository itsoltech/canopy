const key = (scope: string) => `canopy:new-thread-project:${scope}`;
let remembered: { scope: string; projectId: string } | undefined;
let pendingProjectId: string | undefined;

export function recentThreadProject(scope: string): string | undefined {
  if (!scope) return pendingProjectId;

  if (remembered?.scope === scope) return remembered.projectId;

  try {
    return localStorage.getItem(key(scope)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberThreadProject(scope: string, projectId: string): void {
  if (!scope) {
    pendingProjectId = projectId;

    return;
  }

  try {
    localStorage.setItem(key(scope), projectId);

    if (remembered?.scope === scope) remembered = undefined;
  } catch {
    // The selection remains available for this tab when storage is unavailable.
    remembered = { scope, projectId };
  }
}

export function connectRecentThreadProject(scope: string): void {
  if (!pendingProjectId) return;
  rememberThreadProject(scope, pendingProjectId);
  pendingProjectId = undefined;
}
