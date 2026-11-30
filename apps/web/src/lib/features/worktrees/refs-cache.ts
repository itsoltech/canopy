import { queries } from "#lib/shared/queries.svelte.ts";

export const workspaceRefsPrefix = "ListGitRefs:";

/** Workspace listings include inherited settings from every policy scope. */
export function forgetWorkspaceRefs(): void {
  queries.forget((key) => key.startsWith(workspaceRefsPrefix));
}
