import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { pruneThreadBlobs } from "./thread-blobs.ts";

const BATCH = 256;

interface Compaction {
  readonly table: string;
  readonly scope?: string;
  readonly set: string;
  readonly pending: string;
}

// These are SQL identifiers/expressions owned by the implementation, never request input.
const compactions = (now: string, emptyBlob: string): readonly Compaction[] => [
  {
    table: "turns",
    set: "input='{}',usage=NULL,error=NULL,error_code=NULL,interrupt_reason=NULL,resume_reason=NULL,worktree_switch_source_cwd=NULL",
    pending:
      "input<>'{}' OR usage IS NOT NULL OR error IS NOT NULL OR error_code IS NOT NULL OR interrupt_reason IS NOT NULL OR resume_reason IS NOT NULL OR worktree_switch_source_cwd IS NOT NULL",
  },
  {
    table: "turn_steers",
    set: "input='{}',reason=NULL,status=CASE WHEN status IN ('pending','accepted') THEN 'dropped' ELSE status END",
    pending: "input<>'{}' OR reason IS NOT NULL OR status IN ('pending','accepted')",
  },
  {
    table: "agent_bus_calls",
    scope: "source_thread_id=$1",
    set: "arguments='{}',result=NULL,error=NULL",
    pending: "arguments<>'{}' OR result IS NOT NULL OR error IS NOT NULL",
  },
  {
    table: "interaction_requests",
    set: `request='{}',response=NULL,allowed_by_bot_rule=NULL,status=CASE WHEN status='pending' THEN 'expired' ELSE status END,answered_at=coalesce(answered_at,${now}),answer_delivery=CASE WHEN answer_delivery IN ('pending','consumed') THEN 'cancelled' ELSE answer_delivery END`,
    pending:
      "request<>'{}' OR response IS NOT NULL OR allowed_by_bot_rule IS NOT NULL OR status='pending' OR answer_delivery IN ('pending','consumed')",
  },
  {
    table: "goals",
    set: `objective='',last_reason=NULL,native_state=NULL,error=NULL,error_at=NULL,status=CASE WHEN status='achieved' THEN status ELSE 'cancelled' END,finished_at=coalesce(finished_at,${now})`,
    pending:
      "objective<>'' OR last_reason IS NOT NULL OR native_state IS NOT NULL OR error IS NOT NULL OR status NOT IN ('achieved','cancelled')",
  },
  {
    table: "schedules",
    set: "prompt='',name='',status=CASE WHEN status='completed' THEN status ELSE 'cancelled' END,next_run_at=NULL,lease_owner=NULL,lease_until=NULL",
    pending:
      "prompt<>'' OR name<>'' OR status IN ('active','paused') OR lease_owner IS NOT NULL OR lease_until IS NOT NULL",
  },
  {
    table: "worker_commands",
    set: `payload=${emptyBlob},result=NULL,payload_pruned_at=coalesce(payload_pruned_at,${now}),status=CASE WHEN status IN ('pending','delivered') THEN 'expired' ELSE status END,completed_at=coalesce(completed_at,${now})`,
    pending: "octet_length(payload)>0 OR result IS NOT NULL OR status IN ('pending','delivered')",
  },
  {
    table: "thread_message_receipts",
    set: `response=${emptyBlob}`,
    pending: "octet_length(response)>0",
  },
  {
    table: "thread_rewinds",
    set: "draft=NULL,error=NULL",
    pending: "draft IS NOT NULL OR error IS NOT NULL",
  },
  {
    table: "connector_executions",
    set: "result=NULL",
    pending: "result IS NOT NULL",
  },
  {
    table: "import_items",
    set: "snapshot='{}',target='{}',base=NULL,error=NULL,warnings='[]',title='',cwd=''",
    pending:
      "snapshot<>'{}' OR target<>'{}' OR base IS NOT NULL OR error IS NOT NULL OR warnings<>'[]' OR title<>'' OR cwd<>''",
  },
  {
    table: "computer_moves",
    scope: "kind='thread' AND item_id=$1 AND owner_user_id=(SELECT owner_user_id FROM threads WHERE id=$1)",
    set: "payload=NULL,placement='{}',redo='[]',frozen='{}',error='',title=''",
    pending: "payload IS NOT NULL OR placement<>'{}' OR redo<>'[]' OR frozen<>'{}' OR error<>'' OR title<>''",
  },
  {
    table: "computer_agent_calls",
    scope: "actor_kind='thread' AND actor_id=$1 AND owner_user_id=(SELECT owner_user_id FROM threads WHERE id=$1)",
    set: "result=NULL,report_status='dropped',detached=true",
    pending: "result IS NOT NULL OR report_status='pending' OR NOT detached",
  },
  {
    table: "pr_check_watches",
    set: `seen='{}',status='ended',end_reason=coalesce(end_reason,'thread_closed'),ended_at=coalesce(ended_at,${now})`,
    pending: "seen<>'{}' OR status='active'",
  },
  {
    table: "github_mutation_receipts",
    set: "parameters='{}',created_pr=NULL,existing_pr=NULL,detail='',state=CASE WHEN state='prepared' THEN 'failed' ELSE state END",
    pending: "parameters<>'{}' OR created_pr IS NOT NULL OR existing_pr IS NOT NULL OR detail<>'' OR state='prepared'",
  },
  {
    table: "thread_secrets",
    set: "status='revoked',ciphertext=NULL,key_id=NULL,file_path=NULL,label='',description='',placeholder='',name=''",
    pending:
      "ciphertext IS NOT NULL OR key_id IS NOT NULL OR file_path IS NOT NULL OR label<>'' OR description<>'' OR placeholder<>'' OR name<>'' OR status IN ('pending','saved')",
  },
];

const deletions = [
  "background_task_notes",
  "pr_check_notes",
  "thread_visuals",
  "thread_image_publications",
  "thread_transcript_compaction",
  "thread_events",
  "thread_items",
  "worker_event_quarantine",
  "composer_drafts",
  "thread_replication_content_leases",
  "thread_replication_entity_content",
  "thread_replication_snapshot_generations",
  "thread_replication_seed_entities",
  "thread_replication_journal",
  "thread_replication_content",
  "computer_moved_threads",
].map((table) => ({ table, action: `DELETE FROM ${table}`, condition: "thread_id=$1" }));

/** Keep relational identities and receipts, remove the payloads that make history expensive. */
export const pruneThreadContent = (sql: SqlClient.SqlClient, threadId: string) =>
  Effect.gen(function* () {
    const sqlite = isSqlite(sql);
    const key = sqlite ? "rowid" : "ctid";
    const lock = sqlite ? "" : "FOR UPDATE SKIP LOCKED";

    const updates = compactions(
      sqlite ? "strftime('%Y-%m-%dT%H:%M:%f000Z','now')" : "now()",
      sqlite ? "x''" : "''::bytea",
    ).map(({ table, scope, set, pending }) => ({
      table,
      action: `UPDATE ${table} SET ${set}`,
      condition: `(${scope ?? "thread_id=$1"}) AND (${pending})`,
    }));

    let touched = 0;

    for (const { table, action, condition } of [...deletions, ...updates]) {
      const pending = sql.unsafe(`SELECT 1 FROM ${table} WHERE ${condition} LIMIT 1`, [threadId]);

      if (!(yield* pending).length) continue;

      const rows = yield* sql.unsafe(
        `${action} WHERE ${key} IN (SELECT ${key} FROM ${table}
          WHERE ${condition} LIMIT $2 ${lock}) RETURNING 1`,
        [threadId, BATCH - touched],
      );

      touched += rows.length;

      // A short batch can still leave locked rows. Check each category before advancing.
      if (touched === BATCH || (yield* pending).length) return touched;
    }

    touched += yield* pruneThreadBlobs(sql, threadId, BATCH - touched);

    if (touched === BATCH) return touched;

    // Locked references and those beyond the blob limits must wait for another batch.
    if (
      (yield* sql`SELECT 1 FROM attachments WHERE thread_id=${threadId}
      UNION ALL SELECT 1 FROM thread_blobs WHERE thread_id=${threadId}
      UNION ALL SELECT 1 FROM worker_preview_uploads WHERE thread_scope=${threadId} LIMIT 1`).length
    )
      return touched;

    const completed = yield* sql`UPDATE threads SET purge_completed_at=${databaseNow(sql)}
      WHERE id=${threadId} AND purge_completed_at IS NULL RETURNING 1`;

    return touched + completed.length;
  });
