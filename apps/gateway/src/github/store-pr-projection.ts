import { githubRows, sameJson } from "./storage.ts";
import { isSqlite, rowLock } from "../store/storage-sql.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";

export type AccessScope = ({ repository: string } | { account: string }) & { revisionChanged?: boolean };

export type ProjectionScope = AccessScope | { pr: string };

export function projectionStore(sql: SqlClient.SqlClient) {
  const thread = (owner: string, id: string, lock = false) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        id: string;
        pull_request_revision: bigint;
        archived_at: Date | null;
      }>`SELECT id,pull_request_revision,archived_at FROM threads WHERE owner_user_id=${owner} AND id=${id} AND deleted_at IS NULL ${lock ? rowLock(sql) : sql``}`.pipe(
        githubRows(sql),
      );

      if (!rows[0]) return yield* Effect.fail(new ConnectError("Pull request or thread not found", Code.NotFound));

      return rows[0];
    });

  const projection = (owner: string, id: string | Statement.Fragment) => sql`
    SELECT (SELECT count(*) FROM thread_pull_requests l WHERE l.owner_user_id=${owner} AND l.thread_id=${id} AND l.unlinked_at IS NULL) AS count,
    (SELECT s.summary FROM thread_pull_requests l JOIN github_pr_projection_summaries s ON s.owner_user_id=l.owner_user_id AND s.id=l.pull_request_id
      WHERE l.owner_user_id=${owner} AND l.thread_id=${id} AND l.unlinked_at IS NULL
      ORDER BY s.created_at DESC,s.id LIMIT 1) AS summary`;

  const differs = sql`(t.pull_request_count IS DISTINCT FROM p.count OR NOT ${sameJson(sql, sql`t.newest_pull_request`, sql`p.summary`)})`;

  const project = (owner: string, id: string, pr?: string) => {
    // A link's fingerprint and the thread revision commit together under the thread row lock.
    const filter = pr ? sql`AND l.pull_request_id=${pr}` : sql``;

    const mark = sql<{
      pull_request_id: string;
    }>`UPDATE thread_pull_requests AS l SET projected_summary_hash=s.summary_hash FROM github_pr_projection_summaries s
      WHERE l.owner_user_id=${owner} AND l.thread_id=${id} ${filter}
        AND l.unlinked_at IS NULL AND s.owner_user_id=l.owner_user_id AND s.id=l.pull_request_id
        AND l.projected_summary_hash IS DISTINCT FROM s.summary_hash RETURNING pull_request_id`;

    const update = (older: Statement.Fragment) => sql<{ id: string }>`UPDATE threads AS t
      SET pull_request_count=p.count,newest_pull_request=p.summary,pull_request_revision=pull_request_revision+1
      FROM projection p WHERE t.owner_user_id=${owner} AND t.id=${id} AND (${differs} OR ${older}) RETURNING id`;

    if (!isSqlite(sql))
      return sql<{ id: string }>`WITH projection AS (${projection(owner, id)}), marked AS (${mark})
      ${update(sql`EXISTS (SELECT 1 FROM marked WHERE p.summary->'ref'->>'id' IS DISTINCT FROM CAST(pull_request_id AS TEXT))`)}`;

    return Effect.gen(function* () {
      const marked = yield* mark;

      // Under BEGIN IMMEDIATE both reads see the same summaries. Only one link can be newest.
      const older =
        marked.length === 1
          ? sql`p.summary->'ref'->>'id' IS DISTINCT FROM ${marked[0]!.pull_request_id}`
          : sql`${marked.length > 1}`;

      return yield* sql<{ id: string }>`WITH projection AS (${projection(owner, id)}) ${update(older)}`;
    });
  };

  // Page by thread before computing hashes. The lock and the projection below recheck
  // the current state if the link or the thread changed after this read.
  const page = (owner: string, scope: ProjectionScope, after: string | undefined, limit: number) =>
    sql<{ id: string; stale: number }>`
      WITH candidates AS (
        SELECT DISTINCT l.thread_id AS id FROM thread_pull_requests l
        JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
        ${"pr" in scope ? sql`` : sql`JOIN github_pull_requests pr ON pr.owner_user_id=l.owner_user_id AND pr.id=l.pull_request_id`}
        WHERE l.owner_user_id=${owner} AND l.unlinked_at IS NULL AND t.deleted_at IS NULL
          ${after ? sql`AND l.thread_id>${after}` : sql``}
          ${"pr" in scope ? sql`AND l.pull_request_id=${scope.pr}` : sql``}
          ${"repository" in scope ? sql`AND pr.repository_id=${scope.repository}` : sql``}
          ${
            "account" in scope
              ? sql`AND EXISTS (SELECT 1 FROM github_repository_accounts a
            WHERE a.owner_user_id=pr.owner_user_id AND a.repository_id=pr.repository_id AND a.account_id=${scope.account})`
              : sql``
          }
        ORDER BY l.thread_id LIMIT ${limit}
      )
      SELECT t.id, CASE WHEN EXISTS (
        SELECT 1 FROM thread_pull_requests l JOIN github_pr_projection_summaries s
          ON s.owner_user_id=l.owner_user_id AND s.id=l.pull_request_id
        WHERE l.owner_user_id=t.owner_user_id AND l.thread_id=t.id AND l.unlinked_at IS NULL
          ${"pr" in scope ? sql`AND l.pull_request_id=${scope.pr}` : sql``}
          AND l.projected_summary_hash IS DISTINCT FROM s.summary_hash
      ) OR EXISTS (SELECT 1 FROM (${projection(owner, sql`t.id`)}) p WHERE ${differs})
      THEN 1 ELSE 0 END AS stale
      FROM candidates c JOIN threads t ON t.id=c.id AND t.owner_user_id=${owner}
      ORDER BY t.id`;

  const lockedProject = (owner: string, id: string, pr?: string) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql`SELECT id FROM threads WHERE owner_user_id=${owner} AND id=${id}
          AND deleted_at IS NULL ${rowLock(sql, sql`FOR NO KEY UPDATE`)}`;

        if (!rows.length) return [];

        return yield* project(owner, id, pr);
      }),
    );

  return { thread, project, page, lockedProject };
}
