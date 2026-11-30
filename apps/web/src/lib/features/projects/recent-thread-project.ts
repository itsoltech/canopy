const key = (scope: string) => `canopy:new-thread-project:${scope}`;
let remembered: { scope: string; projectId: string } | undefined;

export function recentThreadProject(scope: string): string | undefined {
  if (remembered?.scope === scope) return remembered.projectId;

  try {
    return localStorage.getItem(key(scope)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberThreadProject(scope: string, projectId: string): void {
  try {
    localStorage.setItem(key(scope), projectId);

    if (remembered?.scope === scope) remembered = undefined;
  } catch {
    // The selection remains available for this tab when storage is unavailable.
    remembered = { scope, projectId };
  }
}
