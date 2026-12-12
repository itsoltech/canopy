import { create } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { issueThreadPullRequests } from "../github/issue-thread-prs.ts";
import { ownerModule } from "../store/module-access.ts";
import { projectConnectorAccess } from "./project-access.ts";

const threadLimit = 10;

interface ThreadRow {
  position: number;
  thread_id: string;
  title: string;
  status: string;
  project_label: string;
  branch: string;
}

/** Only identities returned by an authorized source on this page. Linear's optional title slug can change. */
function targets({ items, sources }: connectors.ListIssuesResponse) {
  const fresh = new Set(
    sources.flatMap(({ source, status }) =>
      source && status && !status.stale && (status.state === "ready" || status.state === "partial")
        ? [JSON.stringify([source.sourceId, source.tenantKey])]
        : [],
    ),
  );

  return items.flatMap((item, position) =>
    [item.source, ...item.otherSources].flatMap((source) => {
      if (!source?.accountId || !fresh.has(JSON.stringify([source.sourceId, source.tenantKey]))) return [];
      const { provider, accountId, sourceId, kind } = source;
      const url = item.url.toLowerCase().replace(/\/$/, "");

      const target = {
        position,
        provider,
        accountId,
        key: item.key,
        url: provider === "linear" ? url.replace(/(\/issue\/[^/]+)\/[^/]+$/, "$1") : url,
      };

      // For a native account the current repository selection must still match this checkout.
      if (kind === "native")
        return item.workspaces.flatMap((match) =>
          match.sourceId === sourceId && match.workspace ? [{ ...target, workspace: match.workspace.workspaceId }] : [],
        );

      // A connector mention needs project access even when the owner can still list this issue.
      // Linear's suggested project only chooses a starting workspace. Other granted projects can mention it too.
      return [{ ...target, workspace: "" }];
    }),
  );
}

function threadRows(sql: SqlClient.SqlClient, owner: string, project: string, page: connectors.ListIssuesResponse) {
  const grant = projectConnectorAccess(sql, owner, sql`t.project_id`, {
    id: sql`c.id`,
    allProjects: sql`c.all_projects`,
    noProject: sql`c.no_project`,
  });

  return sql<ThreadRow>`
    WITH targets AS (
      SELECT value->>'position' AS position,value->>'accountId' AS account_id,value->>'key' AS issue_key,
        value->>'url' AS url,value->>'provider' AS provider,value->>'workspace' AS workspace
      FROM json_each(${JSON.stringify(targets(page))})
    ), matched AS (
      SELECT DISTINCT r.position,t.id AS thread_id,t.archived_at,t.updated_at
      FROM targets r CROSS JOIN issue_thread_mentions m
      JOIN threads t ON t.id=m.thread_id AND t.owner_user_id=${owner}
      JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
      JOIN project_workspaces ws ON ws.id=t.workspace_id AND ws.project_id=p.id AND ws.worker_id=t.worker_id
      JOIN workers w ON w.id=t.worker_id AND (w.owner_user_id=t.owner_user_id OR w.owner_user_id IS NULL)
      WHERE m.account_id=r.account_id AND m.provider=r.provider AND m.issue_key=r.issue_key COLLATE NOCASE
        AND (lower(rtrim(m.issue_url,'/'))=r.url OR (r.provider='linear'
          AND lower(substr(m.issue_url,1,length(r.url)+1))=r.url||'/'
          AND instr(rtrim(substr(m.issue_url,length(r.url)+2),'/'),'/')=0))
        AND t.runtime='worker' AND t.deleted_at IS NULL AND t.moved_to IS NULL
        AND p.archived_at IS NULL AND NOT p.config_deleted AND ws.archived_at IS NULL
        AND w.archived_at IS NULL AND w.revoked_at IS NULL
        ${project ? sql`AND t.project_id=${project}` : sql``}
        AND (t.workspace_id=r.workspace OR (r.workspace='' AND EXISTS (
          SELECT 1 FROM connector_accounts c WHERE c.id=m.account_id AND c.owner_user_id=t.owner_user_id
            AND c.status='connected' AND c.connector_type=m.provider AND ${grant})))
        AND ${ownerModule(sql, owner, "threads")}
    ), ranked AS (
      SELECT position,thread_id,row_number() OVER (
        PARTITION BY position ORDER BY archived_at IS NOT NULL,updated_at DESC,thread_id) AS rank
      FROM matched
    )
    SELECT r.position,t.id AS thread_id,t.title,p.name AS project_label,
      CASE WHEN t.archived_at IS NOT NULL THEN 'archived' ELSE t.status END AS status,
      CASE WHEN coalesce(wt.detached_commit,ch.detached_commit,'')='' THEN coalesce(wt.branch,ch.branch,'')
        ELSE '' END AS branch
    FROM ranked r JOIN threads t ON t.id=r.thread_id
    JOIN projects p ON p.id=t.project_id
    LEFT JOIN worktrees wt ON wt.id=t.worktree_id AND wt.owner_user_id=t.owner_user_id AND wt.workspace_id=t.workspace_id
    LEFT JOIN checkout_heads ch ON ch.workspace_id=t.workspace_id AND t.worktree_id IS NULL
    WHERE r.rank<=${threadLimit + 1} ORDER BY r.position,r.rank`;
}

/** Populate the response copy, never the source cache or cursor snapshot. Both reads see the same access state. */
export function issueThreadHistory(owner: string, project: string, page: connectors.ListIssuesResponse, now: number) {
  if (!page.items.length) return Effect.void;

  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* threadRows(sql, owner, project, page);
        const groups = Map.groupBy(rows, (row) => row.position);
        const ids = new Set(rows.map((row) => row.thread_id));
        const pullRequests = ids.size ? yield* issueThreadPullRequests(sql, owner, [...ids], now) : undefined;

        for (const [position, item] of page.items.entries()) {
          const group = groups.get(position) ?? [];
          item.threadHistory = create(connectors.IssueThreadHistorySchema, {
            more: group.length > threadLimit,
            threads: group.slice(0, threadLimit).map((row) => {
              const prs = pullRequests?.get(row.thread_id);

              return {
                threadId: row.thread_id,
                title: row.title,
                status: row.status,
                projectLabel: row.project_label,
                branch: row.branch,
                pullRequests: prs?.links ?? [],
                morePullRequests: prs?.more ?? false,
              };
            }),
          });
        }
      }),
    ),
  );
}
