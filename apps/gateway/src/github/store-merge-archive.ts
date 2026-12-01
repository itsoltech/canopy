import { githubRows } from "./storage.ts";
import type { SqlClient } from "effect/sql";
import { ALL_LINKS_MERGED, mergeArchiveScope } from "../store/thread-merge-archive.ts";

/** Database discovery survives idle clients, gateway restarts and expired producer leases. */
export function githubMergeArchiveStore(sql: SqlClient.SqlClient) {
  return {
    mergeArchiveThreads: (owner: string) =>
      sql<{
        id: string;
      }>`SELECT t.id ${mergeArchiveScope(sql, owner)} AND ${sql.literal(ALL_LINKS_MERGED)} ORDER BY t.id`,
    mergeArchivePullRequests: (owner: string) =>
      sql<{ id: string; refresh: boolean }>`SELECT DISTINCT l.pull_request_id AS id,
          (pr.summary IS NULL OR pr.refresh_detail<>'' OR
            pr.summary_account_id IS DISTINCT FROM r.account_id OR
            c.payload->'summary'->>'state' IS NOT DISTINCT FROM 'merged') AS refresh
        FROM thread_pull_requests l
        JOIN github_pull_requests pr ON pr.owner_user_id=l.owner_user_id AND pr.id=l.pull_request_id
        LEFT JOIN github_repository_accounts r ON r.owner_user_id=pr.owner_user_id AND r.repository_id=pr.repository_id
        LEFT JOIN github_accounts a ON a.owner_user_id=r.owner_user_id AND a.id=r.account_id AND a.status='connected'
        LEFT JOIN github_pr_cache c ON c.owner_user_id=a.owner_user_id AND c.account_id=a.id AND c.access_revision=a.revision
          AND c.cache_key='summary:'||pr.repository_id||':'||pr.number
        WHERE l.owner_user_id=${owner} AND l.unlinked_at IS NULL AND l.thread_id IN (
          SELECT t.id ${mergeArchiveScope(sql, owner)})
        AND (pr.summary->>'state' IS DISTINCT FROM 'merged' OR pr.refresh_detail<>'' OR
          pr.summary_account_id IS DISTINCT FROM r.account_id)
        ORDER BY l.pull_request_id`.pipe(githubRows(sql)),
  };
}
