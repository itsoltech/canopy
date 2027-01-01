/**
 * A thread may auto-link pull requests from its checkout branch only when it is the unambiguous active
 * owner of a dedicated Canopy-managed worktree:
 * - shared workspace checkouts (`worktree_id IS NULL`) and external worktrees are never owned by a thread,
 * - in a dedicated worktree with a main thread and its own side/subagent threads, only the main thread owns it,
 * - if a single side/subagent thread has its own dedicated worktree (without its parent), it owns it,
 * - if multiple active thread families share a worktree, none of them owns it.
 */
export function branchDiscoveryOwnerSql(alias: string): string {
  return `(
    ${alias}.worktree_id IS NOT NULL
    AND ${alias}.archived_at IS NULL AND ${alias}.deleted_at IS NULL
    AND ${alias}.moved_to IS NULL AND ${alias}.purged_at IS NULL
    AND EXISTS (
      SELECT 1 FROM worktrees wt
      WHERE wt.id = ${alias}.worktree_id AND wt.owner_user_id = ${alias}.owner_user_id
        AND NOT wt.external AND wt.removed_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM threads other
      WHERE other.owner_user_id = ${alias}.owner_user_id AND other.worktree_id = ${alias}.worktree_id
        AND other.id <> ${alias}.id
        AND other.archived_at IS NULL AND other.deleted_at IS NULL
        AND other.moved_to IS NULL AND other.purged_at IS NULL
        AND (${alias}.kind <> 'main' OR other.root_thread_id <> ${alias}.root_thread_id)
    )
  )`;
}
