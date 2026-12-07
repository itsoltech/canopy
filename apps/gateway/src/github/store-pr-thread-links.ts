import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { textSet } from "../store/storage-sql.ts";

export interface ThreadLink {
  repository_id: string;
  repository_name: string;
  number: number;
  thread_id: string;
  total: number;
}

interface LinkedCandidate {
  repository_id: string;
  repository_name: string;
  number: number;
  members: string;
}

export const projectPrLinkedRepoKey = (name: string, id: string) => `${name.toLowerCase()}:${id}`;
export const projectPrLinkedLimit = 240;

export const projectPrLinkKey = (name: string, number: number) => `${name.toLowerCase()}#${number}`;

export function projectPrThreadLinks(sql: SqlClient.SqlClient) {
  return {
    projectPrActiveLinks: (owner: string, repositories: readonly string[]) =>
      sql<LinkedCandidate>`
        WITH candidates AS (
          SELECT p.id,p.repository_id,p.repository_name,p.number,MAX(l.last_seen_at) AS recent
          FROM github_pull_requests p
          JOIN thread_pull_requests l ON l.owner_user_id=p.owner_user_id AND l.pull_request_id=p.id
          JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
          WHERE p.owner_user_id=${owner} AND p.host='github.com' AND l.unlinked_at IS NULL
            AND t.deleted_at IS NULL AND t.archived_at IS NULL
            AND lower(p.repository_name) || ':' || p.repository_id IN (${textSet(sql, repositories)})
          GROUP BY p.id,p.repository_id,p.repository_name,p.number
          ORDER BY recent DESC,p.id
          LIMIT ${projectPrLinkedLimit + 1}
        )
        SELECT c.repository_id,c.repository_name,c.number,
          canopy_sha256(group_concat(l.thread_id, ',' ORDER BY l.thread_id)) AS members
        FROM candidates c JOIN thread_pull_requests l ON l.owner_user_id=${owner} AND l.pull_request_id=c.id
        JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
        WHERE l.unlinked_at IS NULL AND t.deleted_at IS NULL AND t.archived_at IS NULL
        GROUP BY c.id,c.repository_id,c.repository_name,c.number,c.recent
        ORDER BY c.recent DESC,c.id`.pipe(
        Effect.map((rows) => {
          const candidates = rows.slice(0, projectPrLinkedLimit);

          const numbers = Map.groupBy(candidates, (row) =>
            projectPrLinkedRepoKey(row.repository_name, row.repository_id),
          );

          const capped = rows.length > projectPrLinkedLimit;

          const membership = candidates.map((row) => JSON.stringify(row)).sort();

          const fingerprint = createHash("sha256")
            .update(JSON.stringify([capped, membership]))
            .digest("base64url");

          return { numbers, fingerprint, capped };
        }),
      ),
    projectPrThreadLinks: (owner: string, keys: readonly string[]) =>
      sql<ThreadLink>`
        SELECT repository_id,repository_name,number,thread_id,total FROM (
          SELECT p.repository_id,p.repository_name,p.number,l.thread_id,
            CAST(COUNT(*) OVER(links) AS INTEGER) AS total,
            ROW_NUMBER() OVER(links ORDER BY l.last_seen_at DESC,l.thread_id) AS rank
          FROM github_pull_requests p
          JOIN thread_pull_requests l ON l.owner_user_id=p.owner_user_id AND l.pull_request_id=p.id
          JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
          WHERE p.owner_user_id=${owner} AND p.host='github.com' AND l.unlinked_at IS NULL
            AND t.deleted_at IS NULL AND t.archived_at IS NULL
            AND lower(p.repository_name) || '#' || CAST(p.number AS TEXT) IN (${textSet(sql, keys)})
          WINDOW links AS (PARTITION BY p.id)
        ) ranked WHERE rank <= 10
        ORDER BY lower(repository_name),number,repository_id,rank`.pipe(
        Effect.map((rows) => Map.groupBy(rows, (row) => projectPrLinkKey(row.repository_name, row.number))),
      ),
  };
}
