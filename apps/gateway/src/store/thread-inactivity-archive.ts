import { isSqlite, rowLock } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "./module-access.ts";
import { archiveRoots } from "./thread-starts.ts";
import { activeResearchThread } from "./autoresearch-preserve.ts";
import { archiveBusy } from "./thread-merge-archive.ts";

const BATCH_SIZE = 32;

function protectedThread(sql: SqlClient.SqlClient) {
  return sql`(
    t.status <> 'idle' OR t.snoozed OR t.moved_to IS NOT NULL OR t.purged_at IS NOT NULL
    OR t.transfer_pending_id IS NOT NULL OR t.memory_audience <> ''
    OR ${isSqlite(sql) ? sql`EXISTS(SELECT 1 FROM json_each(us.settings,'$.sidebar.pinnedThreadIds') WHERE value=t.id)` : sql`coalesce(us.settings #> '{sidebar,pinnedThreadIds}', '[]'::jsonb) ? t.id::text`}
    OR ${activeResearchThread(sql)} OR ${archiveBusy(sql)}
    OR EXISTS (SELECT 1 FROM interaction_requests i WHERE i.thread_id=t.id AND i.answer_delivery IN ('pending','consumed'))
    OR EXISTS (SELECT 1 FROM goals g WHERE g.thread_id=t.id AND g.status NOT IN ('achieved','cancelled'))
    OR EXISTS (SELECT 1 FROM schedules s WHERE s.thread_id=t.id AND s.status IN ('active','paused'))
    OR EXISTS (SELECT 1 FROM thread_secrets s WHERE s.thread_id=t.id AND s.status='pending')
    OR EXISTS (SELECT 1 FROM pr_check_watches w WHERE w.thread_id=t.id AND w.status='active')
    OR EXISTS (SELECT 1 FROM pr_check_notes n WHERE n.thread_id=t.id AND n.status='waiting')
    OR EXISTS (SELECT 1 FROM background_task_notes n WHERE n.thread_id=t.id AND n.status='waiting')
    OR EXISTS (SELECT 1 FROM composer_drafts d WHERE d.owner_user_id=t.owner_user_id AND d.thread_id=t.id
      AND NOT d.sent AND d.expires_at > ${isSqlite(sql) ? sql`strftime('%Y-%m-%dT%H:%M:%f000Z','now')` : sql`statement_timestamp()`})
    OR EXISTS (SELECT 1 FROM thread_provider_switches p WHERE p.thread_id=t.id AND p.state='preparing')
    OR EXISTS (SELECT 1 FROM import_items i WHERE i.thread_id=t.id AND i.status IN ('pending','importing'))
    OR EXISTS (SELECT 1 FROM computer_agent_calls c
      WHERE c.owner_user_id=t.owner_user_id AND c.actor_id=t.id AND c.actor_kind='thread'
        AND c.direction='outgoing' AND c.parent_link AND NOT c.detached
        AND (c.target_id IS NOT NULL OR c.result IS NULL))
    OR coalesce(r.marked_unread, false)
    OR EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.status IN ('completed','failed','interrupted')
      AND u.last_seq > coalesce(r.seen_seq, 0))
  )`;
}

function recentThread(sql: SqlClient.SqlClient) {
  const maximum = isSqlite(sql) ? sql`max` : sql`greatest`;
  const turnTime = sql`${maximum}(u.queued_at, coalesce(u.started_at,u.queued_at),coalesce(u.completed_at,u.queued_at))`;

  return sql`${maximum}(
    t.created_at, coalesce(t.inactivity_archive_reopened_at,t.created_at),
    coalesce((SELECT e.recorded_at FROM thread_events e WHERE e.thread_id=t.id AND e.seq=t.last_seq),t.created_at),
    coalesce((SELECT ${turnTime} FROM turns u WHERE u.thread_id=t.id ORDER BY ${turnTime} DESC LIMIT 1),t.created_at)
  ) > us.cutoff`;
}

// Use the same eligibility predicate for selection and after locking the whole cascade.
function inactiveArchiveQuery(sql: SqlClient.SqlClient, owner: string, only?: string) {
  return sql<{ id: string }>`
    WITH configured AS (
      SELECT user_id,settings,inactivity_archive_changed_at,
        ${
          isSqlite(sql)
            ? sql`CASE WHEN CAST(json_extract(settings,'$.threadAutoArchive.inactiveThreadDays') AS TEXT) REGEXP '^[0-9]{1,5}$'
              THEN CAST(json_extract(settings,'$.threadAutoArchive.inactiveThreadDays') AS INT) ELSE 0 END`
            : sql`CASE WHEN settings #>> '{threadAutoArchive,inactiveThreadDays}' ~ '^[0-9]{1,5}$'
              THEN (settings #>> '{threadAutoArchive,inactiveThreadDays}')::int ELSE 0 END`
        } AS days
      FROM user_settings WHERE user_id=${owner}
    ), policy AS (
      SELECT *, ${
        isSqlite(sql)
          ? sql`strftime('%Y-%m-%dT%H:%M:%f000Z','now','-'||days||' days')`
          : sql`statement_timestamp() - days * interval '24 hours'`
      } AS cutoff
      FROM configured WHERE days BETWEEN 1 AND 36500
    )
    SELECT root.id FROM policy us
    JOIN threads root ON root.owner_user_id=us.user_id AND root.kind='main'
    WHERE us.user_id=${owner} AND ${ownerModule(sql, owner, "threads")}
      AND us.inactivity_archive_changed_at <= us.cutoff
      AND root.archived_at IS NULL AND root.deleted_at IS NULL AND root.origin='user'
      AND root.runtime='worker' AND root.remote_parent_ref IS NULL
      AND NOT EXISTS (SELECT 1 FROM bot_started_threads b WHERE b.thread_id=root.id)
      AND NOT EXISTS (SELECT 1 FROM turns u WHERE root.creation_request_id LIKE 'agent:%'
        AND u.thread_id=root.id AND u.ordinal=1 AND u.trigger IN ('agent_bus','linked_agent'))
      AND root.created_at <= us.cutoff
      ${only ? sql`AND root.id=${only}` : sql``}
      AND NOT EXISTS (
        SELECT 1 FROM (${archiveRoots(sql, owner, sql`root.id`, true)}) family
        JOIN threads t ON t.root_thread_id=family.id
        LEFT JOIN thread_reads r ON r.thread_id=t.id AND r.user_id=us.user_id
        WHERE t.owner_user_id=us.user_id
          AND t.archived_at IS NULL AND t.deleted_at IS NULL
          AND (${protectedThread(sql)} OR ${recentThread(sql)})
      )
    ORDER BY root.created_at, root.id LIMIT ${BATCH_SIZE}`;
}

export const inactiveArchiveCandidates = (sql: SqlClient.SqlClient, owner: string) => inactiveArchiveQuery(sql, owner);

export const inactiveArchiveAllowed = (sql: SqlClient.SqlClient, owner: string, threadId: string) =>
  inactiveArchiveQuery(sql, owner, threadId);

export const lockInactiveArchiveFamily = (sql: SqlClient.SqlClient, owner: string, threadId: string) =>
  Effect.gen(function* () {
    const locked = yield* sql`SELECT id FROM threads
      WHERE owner_user_id=${owner} AND id=${threadId} AND kind='main'
        AND archived_at IS NULL AND deleted_at IS NULL AND purged_at IS NULL
      ${rowLock(sql, sql`FOR NO KEY UPDATE SKIP LOCKED`)}`;

    if (!locked.length) return false;

    // An independently archived or deleted child can reopen during the sweep.
    // Lock it before the active cascade and its eligibility are read.
    yield* sql`SELECT id FROM threads WHERE parent_thread_id=${threadId}
      AND owner_user_id=${owner} AND purged_at IS NULL AND moved_to IS NULL
      ORDER BY id ${rowLock(sql, sql`FOR NO KEY UPDATE`)}`;

    return true;
  });
