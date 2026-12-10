import { isSqlite } from "../store/storage-sql.ts";
import { githubRows } from "./storage.ts";
import type { SqlClient } from "effect/sql";

/** Only the selected, connected account's current access revision can supply a citation. No network path. */
export function githubCitations(sql: SqlClient.SqlClient) {
  return {
    citationCache: (owner: string, thread: string, pr: string, kind: string, resource: string) => {
      const probe =
        kind === "comment" || kind === "review"
          ? { items: [{ [kind]: { id: resource } }] }
          : kind === "review_comment"
            ? { threads: [{ comments: [{ id: resource }] }] }
            : kind === "check"
              ? { checks: [{ nodeId: resource }] }
              : kind === "job"
                ? { jobs: [{ id: resource }] }
                : {};

      const prefix =
        kind === "review_comment"
          ? "reviews"
          : kind === "comment" || kind === "review"
            ? "timeline"
            : kind === "check"
              ? "checks"
              : kind === "job"
                ? "jobs"
                : "logs";

      const cachePart = (n: number) =>
        isSqlite(sql)
          ? sql`coalesce(json_extract('['||replace(json_quote(c.cache_key),':','","')||']', ${`$[${n - 1}]`}), '')`
          : sql`split_part(c.cache_key,':',${n})`;

      const matches = isSqlite(sql)
        ? sqliteCitation(sql, kind, resource)
        : sql`(c.payload @> ${JSON.stringify(probe)}::jsonb
          OR (${kind === "review_comment"} AND c.payload @> ${JSON.stringify({ comments: [{ comment: { id: resource } }] })}::jsonb)
          OR (${kind === "check"} AND (c.payload @> ${JSON.stringify({ checks: [{ url: resource }] })}::jsonb
            OR c.payload @> ${JSON.stringify({ checks: [{ name: resource }] })}::jsonb)))`;

      return sql<{
        repository_name: string;
        number: number;
        serialized_payload: string;
        verified_at: Date;
        source_url: string | null;
        cache_kind: string;
      }>`
        SELECT p.repository_name,p.number,CAST(c.payload AS TEXT) AS serialized_payload,c.verified_at,${cachePart(1)} AS cache_kind,
          (SELECT j.payload->>'html_url' FROM github_pr_cache j
            WHERE j.owner_user_id=c.owner_user_id AND j.account_id=c.account_id AND j.access_revision=c.access_revision
            AND j.cache_key='job:'||p.repository_id||':'||${cachePart(4)}||':'||${resource}
            AND CAST(j.payload->>'run_attempt' AS TEXT)=${cachePart(6)}) AS source_url
        FROM github_pull_requests p
        JOIN thread_pull_requests l ON l.owner_user_id=p.owner_user_id AND l.pull_request_id=p.id
        JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id AND t.deleted_at IS NULL
        JOIN github_repository_accounts r ON r.owner_user_id=p.owner_user_id AND r.repository_id=p.repository_id
        JOIN github_accounts a ON a.owner_user_id=r.owner_user_id AND a.id=r.account_id AND a.status='connected'
        JOIN github_pr_cache c ON c.owner_user_id=a.owner_user_id AND c.account_id=a.id AND c.access_revision=a.revision
        WHERE p.owner_user_id=${owner} AND p.id=${pr} AND l.thread_id=${thread} AND l.unlinked_at IS NULL
        AND ((a.auth_kind='pat' AND EXISTS(SELECT 1 FROM connector_accounts ca
          WHERE ca.owner_user_id=a.owner_user_id AND ca.id=a.connector_account_id AND ca.revision=a.connector_revision
          AND ca.status='connected' AND ca.connector_type='github' AND ca.auth_kind='headers'
          AND ca.url='https://api.githubcopilot.com/mcp/')) OR EXISTS(SELECT 1 FROM github_installation_repositories ir
          JOIN github_installations i USING(owner_user_id,account_id,installation_id)
          WHERE ir.owner_user_id=a.owner_user_id AND ir.account_id=a.id AND ir.repository_id=p.repository_id AND NOT i.suspended))
        AND (c.cache_key LIKE ${prefix + ":"}||p.repository_id||':'||p.number||':%'
          OR (${kind === "check"} AND c.cache_key='summary:'||p.repository_id||':'||p.number)
          OR (${kind === "review_comment"} AND c.cache_key LIKE 'pending:'||p.repository_id||':'||p.number||':%'))
        AND ${matches}
        AND (${kind !== "log"} OR ${cachePart(5)}=${resource})
        ORDER BY c.verified_at DESC LIMIT 1`.pipe(githubRows(sql));
    },
  };
}

function sqliteCitation(sql: SqlClient.SqlClient, kind: string, resource: string) {
  switch (kind) {
    case "comment":
    case "review":
      return sql`EXISTS(SELECT 1 FROM json_each(c.payload, '$.items') i WHERE i.value->>${`$.${kind}.id`}=${resource})`;
    case "review_comment":
      return sql`(EXISTS(SELECT 1 FROM json_each(c.payload,'$.threads') t, json_each(t.value,'$.comments') i WHERE i.value->>'id'=${resource})
        OR EXISTS(SELECT 1 FROM json_each(c.payload,'$.comments') i WHERE i.value->>'$.comment.id'=${resource}))`;
    case "check":
      return sql`EXISTS(SELECT 1 FROM json_each(c.payload,'$.checks') i WHERE ${resource} IN (i.value->>'nodeId',i.value->>'url',i.value->>'name'))`;
    case "job":
      return sql`EXISTS(SELECT 1 FROM json_each(c.payload,'$.jobs') i WHERE i.value->>'id'=${resource})`;
    default:
      return sql`json_type(c.payload)='object'`;
  }
}
