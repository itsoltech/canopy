import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { textSet } from "../store/storage-sql.ts";

interface ThreadLink {
  repository_id: string;
  repository_name: string;
  number: number;
  thread_id: string;
  total: number;
}

export const projectPrLinkKey = (name: string, number: number) => `${name.toLowerCase()}#${number}`;

export function projectPrThreadLinks(sql: SqlClient.SqlClient) {
  return {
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
