import type { ThreadTrigger } from "@canopy/domain/automations";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { canonicalTime } from "../sql-values.ts";
import { databaseNow } from "./storage-sql.ts";

const batchSize = 10;

interface Position {
  at: string;
  id: string;
}

export interface FlowThread {
  threadId: string;
  title: string;
  state: string;
  branch: string;
}

function activeThreads(sql: SqlClient.SqlClient, owner: string, projectId: string, source = sql``) {
  return sql`t.id AS threadId, t.title, t.status AS state, coalesce(w.branch,h.branch,'') AS branch
      FROM projects p JOIN threads t ON t.project_id=p.id AND t.owner_user_id=p.owner_user_id
      ${source}
      LEFT JOIN worktrees w ON w.id=t.worktree_id AND w.owner_user_id=p.owner_user_id AND w.project_id=p.id
        AND w.removed_at IS NULL AND w.detached_commit=''
      LEFT JOIN checkout_heads h ON t.worktree_id IS NULL AND h.workspace_id=t.workspace_id AND h.detached_commit=''
      WHERE p.id=${projectId} AND p.owner_user_id=${owner} AND p.archived_at IS NULL AND NOT p.config_deleted
        AND t.archived_at IS NULL AND t.status<>'archived' AND t.deleted_at IS NULL AND t.moved_to IS NULL`;
}

export function readThreadSamples(owner: string, projectId: string, limit: number) {
  return SqlClient.SqlClient.use(
    (sql) => sql<FlowThread>`SELECT ${activeThreads(sql, owner, projectId)}
      ORDER BY t.updated_at DESC, t.id DESC LIMIT ${limit}`,
  );
}

export function readThreadEvents(owner: string, trigger: ThreadTrigger, since: string, after?: Position) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // Leave the current millisecond open. A later commit in it could have a lower turn ID.
    const before = canonicalTime(new Date());
    const start = canonicalTime(since);
    const approval = trigger.event === "approvalRequested";
    const at = approval ? sql`i.created_at` : sql`u.completed_at`;
    const id = approval ? sql`i.id` : sql`u.id`;

    // Match the worker_pool_interactions and turns_last_activity indexes so that
    // SQLite can skip old history in each thread, including on an empty poll.
    const source = approval
      ? sql`JOIN interaction_requests i ON i.thread_id=t.id AND i.kind='permission'
              AND i.status='pending' AND i.routed_to='human' AND (i.expires_at IS NULL OR i.expires_at>${databaseNow(sql)})
              AND coalesce(i.answered_at,i.created_at)>=${after?.at ?? start}
            JOIN turns u ON u.thread_id=t.id AND u.id=i.turn_id AND u.status IN ('queued','running')`
      : sql`JOIN turns u ON u.thread_id=t.id AND u.status=${trigger.event}
              AND max(u.queued_at,coalesce(u.started_at,u.queued_at),coalesce(u.completed_at,u.queued_at))>=${after?.at ?? start}`;

    const rows = yield* sql<FlowThread & Position>`
      SELECT ${at} AS at, ${id} AS id, ${activeThreads(sql, owner, trigger.projectId, source)}
        AND u.trigger='user' AND u.author_user_id=${owner} AND json_type(u.input,'$.humanAuthored')='true'
        AND u.withdrawn IS NULL AND u.rewind_id IS NULL
        AND ${at}>${start} AND ${at}<${before}
        ${after ? sql`AND (${at},${id})>(${after.at},${after.id})` : sql``}
      ORDER BY ${at},${id} LIMIT ${batchSize + 1}`;

    const more = rows.length > batchSize;
    const page = rows.slice(0, batchSize);
    const last = page.at(-1);
    const next = more && last ? { at: last.at, id: last.id } : { at: before, id: "" };

    return { page, more, next: after && before <= after.at ? after : next };
  });
}
