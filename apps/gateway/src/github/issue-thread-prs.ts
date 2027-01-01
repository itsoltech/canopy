import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { uuidSet } from "../store/storage-sql.ts";
import { selectedRepositoryAccess } from "./store-project-repositories.ts";
import { githubRows } from "./storage.ts";

const limit = 5;

interface ThreadPullRequests {
  links: github.PullRequestLink[];
  more: boolean;
}

interface LinkedSummary {
  thread_id: string;
  summary: JsonValue;
  expired: boolean;
}

function issueLink(row: LinkedSummary) {
  const { ref, title, state, checksState, checksCount, updatedAt, verifiedAt } = fromJson(
    github.PullRequestSummarySchema,
    row.summary,
  );

  return create(github.PullRequestLinkSchema, {
    summary: {
      ...(ref && { ref }),
      title,
      state,
      checksState,
      checksCount,
      ...(updatedAt && { updatedAt }),
      ...(verifiedAt && { verifiedAt }),
    },
    stale: row.expired,
  });
}

/** Read in the issue history transaction. The durable last-known summary has no access revision. */
export function issueThreadPullRequests(
  sql: SqlClient.SqlClient,
  owner: string,
  threadIds: readonly string[],
  now: number,
): Effect.Effect<Map<string, ThreadPullRequests>, SqlError.SqlError> {
  if (!threadIds.length) return Effect.succeed(new Map());
  const catalogueAfter = new Date(now - 900_000);

  return sql<LinkedSummary>`
    WITH linked AS MATERIALIZED (
      SELECT l.thread_id,p.id,p.repository_id,p.repository_name,p.number,p.node_id,c.payload->'summary' AS summary,
        (c.expires_at<=${new Date(now)} OR coalesce(c.payload->>'stale',false)) AS expired
      FROM thread_pull_requests l
      JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
      JOIN github_pull_requests p ON p.owner_user_id=l.owner_user_id AND p.id=l.pull_request_id
      JOIN github_repository_accounts m ON m.owner_user_id=p.owner_user_id AND m.repository_id=p.repository_id
        AND lower(m.repository_name)=lower(p.repository_name)
      JOIN github_accounts a ON a.owner_user_id=m.owner_user_id AND a.id=m.account_id AND a.status='connected'
      JOIN github_pr_cache c ON c.owner_user_id=a.owner_user_id AND c.account_id=a.id AND c.access_revision=a.revision
        AND c.cache_key='summary:'||p.repository_id||':'||p.number
      WHERE l.owner_user_id=${owner} AND l.thread_id IN (${uuidSet(sql, threadIds)}) AND l.unlinked_at IS NULL
        AND t.deleted_at IS NULL AND t.purged_at IS NULL AND t.moved_to IS NULL
        AND p.host='github.com' AND a.host=p.host AND c.verified_at IS NOT NULL
        AND c.payload->>'accountId'=a.id AND c.payload->>'accessRevision'=CAST(a.revision AS TEXT)
        AND ${selectedRepositoryAccess(sql, catalogueAfter)}
    ), ranked AS (
      SELECT thread_id,summary,expired,
        row_number() OVER (PARTITION BY thread_id ORDER BY (summary->>'state' IN ('open','draft')) DESC,
          summary->>'updatedAt' DESC NULLS LAST,id) AS position
      FROM linked
      WHERE summary->>'$.ref.id'=id AND summary->>'$.ref.host'='github.com'
        AND summary->>'$.ref.repositoryId'=repository_id AND lower(summary->>'$.ref.repositoryName')=lower(repository_name)
        AND summary->>'$.ref.number'=number AND summary->>'$.ref.nodeId'=node_id
        AND summary->>'state' IN ('open','draft','closed','merged')
    )
    SELECT thread_id,summary,expired FROM ranked WHERE position<=${limit + 1} ORDER BY thread_id,position`.pipe(
    githubRows(sql),
    Effect.map((rows) => {
      const result = new Map<string, ThreadPullRequests>();

      for (const [thread, group] of Map.groupBy(rows, (row) => row.thread_id))
        result.set(thread, { links: group.slice(0, limit).map(issueLink), more: group.length > limit });

      return result;
    }),
  );
}
