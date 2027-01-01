import { branchDiscoveryOwnerSql } from "./pr-branch-ownership.ts";
import { databaseNow, isSqlite, uuidSet } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";

// Only spawn_thread delegates to its local parent. User-created side threads and
// independent start_thread roots keep their own notifications.
export const AUTOMATIC_PR_RECIPIENT =
  "CASE WHEN t.kind='side' AND t.origin='agent' THEN t.parent_thread_id ELSE t.id END";

const automaticLinkEligible = (threadAlias: string, linkAlias: string) =>
  `(${linkAlias}.source='manual' OR ${linkAlias}.evidence<>'branch' OR ${branchDiscoveryOwnerSql(threadAlias)})`;

// A direct unlink by the recipient wins over branch discovery in its subagents.
// Branch-only links trigger automatic notifications only for the unambiguous owner of a dedicated worktree.
// Explicit watches always require a link in the calling thread.
export const WATCH_LINKED = `CASE WHEN w.call_id IS NOT NULL THEN EXISTS (
  SELECT 1 FROM thread_pull_requests l
  WHERE l.owner_user_id=w.owner_user_id AND l.thread_id=w.thread_id
    AND l.pull_request_id=w.pull_request_id AND l.unlinked_at IS NULL
) ELSE NOT EXISTS (
  SELECT 1 FROM thread_pull_requests l
  WHERE l.owner_user_id=w.owner_user_id AND l.thread_id=w.thread_id
    AND l.pull_request_id=w.pull_request_id AND l.unlinked_at IS NOT NULL
) AND (
  EXISTS (
    SELECT 1 FROM thread_pull_requests l
    JOIN threads recipient ON recipient.owner_user_id=l.owner_user_id AND recipient.id=l.thread_id
    WHERE l.owner_user_id=w.owner_user_id AND l.thread_id=w.thread_id
      AND l.pull_request_id=w.pull_request_id AND l.unlinked_at IS NULL
      AND ${automaticLinkEligible("recipient", "l")}
  ) OR EXISTS (
    SELECT 1 FROM threads child
    JOIN thread_pull_requests l ON l.owner_user_id=child.owner_user_id AND l.thread_id=child.id
    WHERE child.owner_user_id=w.owner_user_id AND child.parent_thread_id=w.thread_id
      AND child.kind='side' AND child.origin='agent' AND child.archived_at IS NULL
      AND child.deleted_at IS NULL AND child.moved_to IS NULL AND child.purged_at IS NULL
      AND l.pull_request_id=w.pull_request_id AND l.unlinked_at IS NULL
      AND ${automaticLinkEligible("child", "l")}
  )
) END`;

export const automaticPrNotificationsEnabled = (sql: SqlClient.SqlClient, thread: Statement.Fragment) => sql`EXISTS (
  SELECT 1 FROM threads t
  LEFT JOIN project_settings ps ON ps.project_id=t.project_id
  LEFT JOIN user_settings us ON us.user_id=t.owner_user_id
  WHERE t.id=${thread} AND t.id=${sql.literal(AUTOMATIC_PR_RECIPIENT)} AND coalesce(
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
    SELECT ${Bun.randomUUIDv7()},t.owner_user_id,r.id,${pullRequest},${isSqlite(sql) ? sql`'["complete"]'` : sql`ARRAY['complete']`},1,${head}
    FROM threads t
    JOIN threads r ON r.owner_user_id=t.owner_user_id AND r.id=${sql.literal(AUTOMATIC_PR_RECIPIENT)}
    JOIN thread_pull_requests link ON link.owner_user_id=t.owner_user_id AND link.thread_id=t.id
      AND link.pull_request_id=${pullRequest} AND link.unlinked_at IS NULL
    WHERE t.owner_user_id=${owner} AND t.id=${thread}
      AND ${sql.literal(automaticLinkEligible("t", "link"))}
      AND r.archived_at IS NULL AND r.deleted_at IS NULL AND r.moved_to IS NULL AND r.purged_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM thread_pull_requests l WHERE l.owner_user_id=r.owner_user_id
        AND l.thread_id=r.id AND l.pull_request_id=${pullRequest} AND l.unlinked_at IS NOT NULL)
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.purged_at IS NULL
    ON CONFLICT (owner_user_id,thread_id,pull_request_id) WHERE call_id IS NULL AND status='active' DO NOTHING`.pipe(
    Effect.asVoid,
  );
};

export const unlinkAutomaticPrWatch = (sql: SqlClient.SqlClient, owner: string, thread: string, pullRequest: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const ended = yield* sql<{ id: string }>`UPDATE pr_check_watches AS w SET status='ended',end_reason='unlinked',
      ended_at=${databaseNow(sql)},updated_at=${databaseNow(sql)}
      WHERE owner_user_id=${owner} AND pull_request_id=${pullRequest}
        AND thread_id=(SELECT ${sql.literal(AUTOMATIC_PR_RECIPIENT)} FROM threads t WHERE t.owner_user_id=${owner} AND t.id=${thread})
        AND NOT ${sql.literal(WATCH_LINKED)}
        AND call_id IS NULL AND status='active' RETURNING id`;

      if (ended.length)
        yield* sql`UPDATE pr_check_notes SET status='cancelled',reason='watch unlinked',updated_at=${databaseNow(sql)}
      WHERE watch_id IN (${uuidSet(
        sql,
        ended.map((row) => row.id),
      )}) AND status='waiting'`;
    }),
  );
