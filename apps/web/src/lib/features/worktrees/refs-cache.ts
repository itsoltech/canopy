import type { ui } from "@canopy/contracts";
import type { QuerySnapshot } from "@canopy/domain/shared-query";
import { queries, type SharedRead } from "#lib/shared/queries.svelte.ts";

export const workspaceRefsPrefix = "ListGitRefs:";

export function linkedWorktreeOptions(snapshot: QuerySnapshot<ui.ListGitRefsResponse> | undefined, id: string) {
  const refs = snapshot?.data;

  const worktree =
    refs?.supported && refs.refs?.isRepo
      ? refs.worktrees.find((item) => item.id === id && !item.unavailableReason && !item.removedAt)
      : undefined;

  // An invalidated response can finish before the next read starts. Its absence is still provisional.
  const loading =
    !worktree && (!snapshot || snapshot.loading || (!snapshot.error && (!snapshot.loaded || snapshot.stale)));

  return { worktree, loading };
}

export async function revalidateWorktreeLink(read: SharedRead<ui.ListGitRefsResponse>, id: string): Promise<void> {
  const snapshot = read.snapshot;

  // A missing worktree may have been created after this read started. Reload invalidates the in-flight
  // result for this purpose and a watched key reads again as soon as the running request ends.
  if (!snapshot.loading || !linkedWorktreeOptions(snapshot, id).worktree) await read.reload();
}

/** Workspace listings include inherited settings from every policy scope. */
export function forgetWorkspaceRefs(): void {
  queries.forget((key) => key.startsWith(workspaceRefsPrefix));
}
