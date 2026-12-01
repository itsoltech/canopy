import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { githubRows } from "./storage.ts";
import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { PullRequestRow } from "./store-pull-requests.ts";

export function githubPrList(sql: SqlClient.SqlClient) {
  return {
    prPickerContext: (owner: string, id: string) =>
      sql<{ git_origin: string; branch: string; base_ref: string }>`
      SELECT coalesce(w.git_origin,'') AS git_origin,coalesce(wt.base_ref,'') AS base_ref,
        CASE WHEN coalesce(wt.detached_commit,ch.detached_commit,'')<>'' THEN ''
        WHEN coalesce(wt.branch,ch.branch,g.context->>'branch','')=g.context->>'branch'
          THEN coalesce(nullif(g.context->>'pushRef',''),g.context->>'branch','')
        ELSE coalesce(wt.branch,ch.branch,g.context->>'branch','') END AS branch
      FROM threads t LEFT JOIN (project_workspaces w JOIN projects p ON p.id=w.project_id)
        ON w.id=t.workspace_id AND p.owner_user_id=t.owner_user_id
      LEFT JOIN worktrees wt ON wt.id=t.worktree_id AND wt.owner_user_id=t.owner_user_id AND wt.removed_at IS NULL
      LEFT JOIN checkout_heads ch ON ch.workspace_id=t.workspace_id AND t.worktree_id IS NULL
      LEFT JOIN github_git_contexts g ON g.id=(SELECT id FROM github_git_contexts WHERE owner_user_id=t.owner_user_id AND thread_id=t.id ORDER BY id DESC LIMIT 1)
      WHERE t.owner_user_id=${owner} AND t.id=${id} AND t.deleted_at IS NULL`,
    prList: (owner: string, id: string, pageSize = 20, offset = 0) =>
      Effect.gen(function* () {
        const current = (yield* sql<{ pull_request_revision: bigint }>`SELECT pull_request_revision FROM threads
        WHERE owner_user_id=${owner} AND id=${id} AND deleted_at IS NULL`.pipe(githubRows(sql)))[0];

        if (!current) return yield* Effect.fail(new ConnectError("Thread not found", Code.NotFound));

        const count =
          (yield* sql<{ total: number }>`SELECT CAST(count(*) AS INTEGER) AS total FROM thread_pull_requests
          WHERE owner_user_id=${owner} AND thread_id=${id} AND unlinked_at IS NULL`.pipe(githubRows(sql)))[0]?.total ??
          0;

        const rows = yield* sql<
          PullRequestRow & {
            source: string;
            evidence: string;
            current_branch: boolean;
            created_at: Date;
            payload: JsonValue | null;
            last_known: JsonValue | null;
            has_current_branch: boolean;
            expired: boolean;
            watched_until: Date | null;
          }
        >`SELECT q.*,${isSqlite(sql) ? sql`max` : sql`bool_or`}(current_branch) OVER () AS has_current_branch FROM (SELECT p.id,p.repository_id,p.repository_name,p.number,p.node_id,p.refresh_detail,p.refreshed_at,l.source,l.evidence,l.created_at,c.payload,
        (c.payload IS NULL OR coalesce(c.expires_at<=${databaseNow(sql)},true)) AS expired,
        (SELECT max(w.expires_at) FROM pr_check_watches w WHERE w.owner_user_id=l.owner_user_id AND w.thread_id=l.thread_id
          AND w.pull_request_id=l.pull_request_id AND w.status='active') AS watched_until,
        CASE WHEN p.summary_account_id=a.id THEN p.summary END AS last_known,
        coalesce((c.payload->>'headRef')=coalesce(nullif(g.context->>'pushRef',''),g.context->>'branch')
          AND nullif(g.context->>'branch','') IS NOT NULL
          AND coalesce(CAST(g.context->'ambiguous' AS TEXT),'false') IN ('false','"false"','null')
          AND ((c.payload->'summary'->>'state') IN ('open','draft') OR (c.payload->'summary'->>'headSha')=g.context->>'headOid')
          AND ${
            isSqlite(sql)
              ? sql`EXISTS(SELECT 1 FROM json_each(g.context,'$.remotes') r, json_each(r.value,'$.pushRepositories') n WHERE r.value->>'name'=g.context->>'pushRemote' AND lower(n.value)=lower('github.com/'||(c.payload->>'headRepositoryName')))`
              : sql`EXISTS(SELECT 1 FROM jsonb_array_elements(g.context->'remotes') r,
            jsonb_array_elements_text(r->'pushRepositories') n
            WHERE r->>'name'=g.context->>'pushRemote' AND lower(n)=lower('github.com/'||(c.payload->>'headRepositoryName')))`
          },false) AS current_branch
        FROM thread_pull_requests l JOIN github_pull_requests p ON p.owner_user_id=l.owner_user_id AND p.id=l.pull_request_id
        LEFT JOIN github_git_contexts g ON g.id=(SELECT id FROM github_git_contexts WHERE owner_user_id=l.owner_user_id
          AND thread_id=l.thread_id ORDER BY id DESC LIMIT 1)
        LEFT JOIN github_repository_accounts r ON r.owner_user_id=p.owner_user_id AND r.repository_id=p.repository_id
        LEFT JOIN github_accounts a ON a.owner_user_id=r.owner_user_id AND a.id=r.account_id AND a.status='connected'
        LEFT JOIN github_pr_cache c ON c.owner_user_id=a.owner_user_id AND c.account_id=a.id AND c.access_revision=a.revision
          AND c.cache_key='summary:'||p.repository_id||':'||p.number
        WHERE l.owner_user_id=${owner} AND l.thread_id=${id} AND l.unlinked_at IS NULL
        ) q ORDER BY (coalesce(payload->'summary',last_known)->>'state' IN ('open','draft')) DESC NULLS LAST,
        coalesce(payload->'summary',last_known)->>'updatedAt' DESC NULLS LAST,id
        LIMIT ${Math.max(1, Math.min(20, pageSize || 20))} OFFSET ${offset}`.pipe(githubRows(sql));

        return create(github.ThreadPullRequestsResponseSchema, {
          revision: BigInt(current.pull_request_revision),
          totalCount: count,
          nextOffset: offset + rows.length < count ? offset + rows.length : 0,
          hasCurrentBranch: rows[0]?.has_current_branch ?? false,
          links: rows.map((r) => ({
            summary: r.payload
              ? fromJson(github.PullRequestSnapshotSchema, r.payload).summary
              : r.last_known
                ? fromJson(github.PullRequestSummarySchema, r.last_known)
                : {
                    ref: {
                      id: r.id,
                      host: "github.com",
                      repositoryId: r.repository_id,
                      repositoryName: r.repository_name,
                      number: r.number,
                      nodeId: r.node_id,
                    },
                    state: "unavailable",
                  },
            // A refresh lease without a payload still serves only the last known summary.
            stale: r.expired,
            detail: r.refresh_detail,
            source: r.source,
            evidence: r.evidence,
            currentBranch: r.current_branch,
            createdAt: { seconds: BigInt(Math.floor(Number(new Date(r.created_at)) / 1000)) },
            ...(r.watched_until && { watchedUntil: timestampFromDate(new Date(r.watched_until)) }),
          })),
        });
      }),
  };
}
