import { databaseNow, isSqlite, uuidSet } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";

export const automaticPrNotificationsEnabled = (sql: SqlClient.SqlClient, thread: Statement.Fragment) => sql`EXISTS (
  SELECT 1 FROM threads t
  LEFT JOIN project_settings ps ON ps.project_id=t.project_id
  LEFT JOIN user_settings us ON us.user_id=t.owner_user_id
  WHERE t.id=${thread} AND coalesce(
    ${
      isSqlite(sql)
        ? sql`json_extract(ps.settings, '$.threadDefaults.notifyOnLinkedPullRequests'),
            json_extract(us.settings, '$.threadDefaults.notifyOnLinkedPullRequests')`
        : sql`(ps.settings #>> '{threadDefaults,notifyOnLinkedPullRequests}')::boolean,
            (us.settings #>> '{threadDefaults,notifyOnLinkedPullRequests}')::boolean`
    }, true))`;

/** Called in the same transaction as the link. Rediscovery preserves the watch's progress. */
export const watchNewPullRequestLink = (
  sql: SqlClient.SqlClient,
  owner: string,
  thread: string,
  pullRequest: string,
  state: string | undefined,
  head: string,
) => {
  if (state === "merged" || state === "closed") return Effect.void;

  return sql`INSERT INTO pr_check_watches (id,owner_user_id,thread_id,pull_request_id,notify_on,hops,head_sha)
    SELECT ${Bun.randomUUIDv7()},t.owner_user_id,t.id,${pullRequest},${isSqlite(sql) ? sql`'["complete"]'` : sql`ARRAY['complete']`},1,${head}
    FROM threads t WHERE t.owner_user_id=${owner} AND t.id=${thread}
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.purged_at IS NULL
    ON CONFLICT (owner_user_id,thread_id,pull_request_id) WHERE call_id IS NULL AND status='active' DO NOTHING`.pipe(
    Effect.asVoid,
  );
};

export const unlinkAutomaticPrWatch = (sql: SqlClient.SqlClient, owner: string, thread: string, pullRequest: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const ended = yield* sql<{ id: string }>`UPDATE pr_check_watches SET status='ended',end_reason='unlinked',
      ended_at=${databaseNow(sql)},updated_at=${databaseNow(sql)}
      WHERE owner_user_id=${owner} AND thread_id=${thread} AND pull_request_id=${pullRequest}
        AND call_id IS NULL AND status='active' RETURNING id`;

      if (ended.length)
        yield* sql`UPDATE pr_check_notes SET status='cancelled',reason='watch unlinked',updated_at=${databaseNow(sql)}
      WHERE watch_id IN (${uuidSet(
        sql,
        ended.map((row) => row.id),
      )}) AND status='waiting'`;
    }),
  );
