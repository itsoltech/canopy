import { githubRows, sameJson } from "./storage.ts";
import { databaseNow, isSqlite, secondsFromNow, uuidSet } from "../store/storage-sql.ts";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { AccountRow } from "./records.ts";
import type { PullRequestRow } from "./store-pull-requests.ts";

export function githubPollingStore(sql: SqlClient.SqlClient) {
  return {
    // Check only the identities and versions of idle producers, without reading any private payload or token.
    watchVersions: (owner: string, ids: string[], catalogueAfter: Date) =>
      sql<{
        id: string;
        account_id: string;
        access_revision: bigint;
        mapping_revision: bigint;
        generation: bigint;
        verified_at: Date;
      }>`SELECT p.id,c.account_id,c.access_revision,r.revision AS mapping_revision,c.generation,c.verified_at
        FROM github_pull_requests p
        JOIN github_repository_accounts r ON r.owner_user_id=p.owner_user_id AND r.repository_id=p.repository_id
          AND lower(r.repository_name)=lower(p.repository_name)
        JOIN github_accounts a ON a.owner_user_id=r.owner_user_id AND a.id=r.account_id AND a.status='connected'
        JOIN github_pr_cache c ON c.owner_user_id=a.owner_user_id AND c.account_id=a.id AND c.access_revision=a.revision
          AND c.cache_key='summary:'||p.repository_id||':'||p.number
        WHERE p.owner_user_id=${owner} AND p.id IN (${uuidSet(sql, ids)})
          AND c.verified_at IS NOT NULL AND c.payload IS NOT NULL
          AND ((a.auth_kind='device' AND a.catalog_verified_at>${catalogueAfter} AND EXISTS (
            SELECT 1 FROM github_installation_repositories ir JOIN github_installations i USING(owner_user_id,account_id,installation_id)
            WHERE ir.owner_user_id=a.owner_user_id AND ir.account_id=a.id AND ir.repository_id=p.repository_id
              AND lower(ir.full_name)=lower(p.repository_name) AND NOT i.suspended))
          OR (a.auth_kind='pat' AND EXISTS (
            SELECT 1 FROM connector_accounts ca WHERE ca.owner_user_id=a.owner_user_id AND ca.id=a.connector_account_id
              AND ca.revision=a.connector_revision AND ca.status='connected' AND ca.connector_type='github'
              AND ca.auth_kind='headers' AND ca.url='https://api.githubcopilot.com/mcp/')))`.pipe(githubRows(sql)),
    cacheChecks: (row: AccountRow, repository: string, number: number, head: string, state: string, count: number) =>
      sql`UPDATE github_pr_cache AS c SET payload=${
        isSqlite(sql)
          ? sql`json_set(c.payload,'$.summary.checksState',${state},'$.summary.checksCount',${count})`
          : sql`jsonb_set(jsonb_set(c.payload,
        '{summary,checksState}',${JSON.stringify(state)}::jsonb),'{summary,checksCount}',${JSON.stringify(count)}::jsonb)`
      },
        generation=generation+1
        WHERE owner_user_id=${row.owner_user_id} AND account_id=${row.id}
        AND access_revision=CAST(${row.revision} AS BIGINT) AND cache_key=${`summary:${repository}:${number}`}
        AND payload->'summary'->>'headSha'=${head}
        AND EXISTS(SELECT 1 FROM github_accounts a WHERE a.owner_user_id=c.owner_user_id AND a.id=c.account_id
          AND a.revision=c.access_revision AND a.status='connected')
        AND EXISTS(SELECT 1 FROM github_repository_accounts r WHERE r.owner_user_id=c.owner_user_id
          AND r.repository_id=${repository} AND r.account_id=c.account_id)`,
    pollCandidates: (owner: string) =>
      sql<PullRequestRow>`SELECT DISTINCT p.* FROM github_pull_requests p
      JOIN thread_pull_requests l ON l.owner_user_id=p.owner_user_id AND l.pull_request_id=p.id AND l.unlinked_at IS NULL
      JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
      JOIN github_repository_accounts r ON r.owner_user_id=p.owner_user_id AND r.repository_id=p.repository_id
      JOIN github_accounts a ON a.owner_user_id=r.owner_user_id AND a.id=r.account_id AND a.status='connected'
      JOIN github_pr_cache c ON c.owner_user_id=a.owner_user_id AND c.account_id=a.id AND c.access_revision=a.revision
        AND c.cache_key='summary:'||p.repository_id||':'||p.number
      WHERE p.owner_user_id=${owner} AND t.deleted_at IS NULL AND t.archived_at IS NULL
      AND c.payload->'summary'->>'state' IN ('open','draft') AND (
        EXISTS(SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.status IN ('running','queued')) OR
        EXISTS(SELECT 1 FROM github_git_contexts g WHERE g.owner_user_id=t.owner_user_id AND g.thread_id=t.id
          AND g.observed_at>${secondsFromNow(sql, -900)}))
      ORDER BY p.repository_name,p.number LIMIT 100`.pipe(githubRows(sql)),
    cacheHeader: (row: AccountRow, repository: string, number: number, summary: Schema.JsonObject) =>
      sql.withTransaction(
        Effect.gen(function* () {
          return yield* sql`UPDATE github_pr_cache AS c SET payload=${
            isSqlite(sql)
              ? sql`json_set(CASE WHEN c.payload->'summary'->>'headSha' IS DISTINCT FROM ${summary["headSha"] ?? null} THEN json_set(c.payload,'$.checks',json('[]')) ELSE c.payload END,'$.summary',json(${JSON.stringify(summary)}),'$.stale',json('true'))`
              : sql`jsonb_set(jsonb_set(
          CASE WHEN c.payload->'summary'->>'headSha' IS DISTINCT FROM ${summary["headSha"] ?? null}::text
            THEN jsonb_set(c.payload,'{checks}','[]'::jsonb) ELSE c.payload END,'{summary}',${JSON.stringify(summary)}::jsonb),
          '{stale}','true'::jsonb)`
          },expires_at=${isSqlite(sql) ? sql`min` : sql`least`}(c.expires_at,${databaseNow(sql)}),generation=generation+1
          WHERE owner_user_id=${row.owner_user_id} AND account_id=${row.id} AND access_revision=CAST(${row.revision} AS BIGINT)
          AND cache_key=${`summary:${repository}:${number}`} AND payload IS NOT NULL
          AND NOT ${sameJson(sql, sql`payload->'summary'`, sql`${JSON.stringify(summary)}`)}
          AND EXISTS(SELECT 1 FROM github_accounts a WHERE a.owner_user_id=c.owner_user_id AND a.id=c.account_id
            AND a.revision=c.access_revision AND a.status='connected')
          AND EXISTS(SELECT 1 FROM github_repository_accounts r WHERE r.owner_user_id=c.owner_user_id
            AND r.repository_id=${repository} AND r.account_id=c.account_id)`;
        }),
      ),
  };
}
