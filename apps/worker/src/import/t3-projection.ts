import type { T3Database } from "./t3-database.ts";

export type Projection = "v2" | "v1";

const TABLES = {
  v1: { threads: "projection_threads", messages: "projection_thread_messages" },
  v2: { threads: "orchestration_v2_projection_threads", messages: "orchestration_v2_projection_messages" },
};

export interface T3Thread {
  id: string;
  title: string;
  cwd: string;
  branch: string;
  parent: string;
  subagent: number;
  project: string;
  accessibleProject: number;
  forkType: string;
  forkParent: string;
  forkRun: string;
  forkRuns: string | null;
  sideChat: number;
  legacyHistory: number;
  created: string;
  updated: string;
  archived: number;
  deleted: number;
  legacy: number;
}

export interface T3Message {
  id: string;
  role: string;
  text: string | null;
  created: string;
  updated: string;
  streaming: number;
}

export function hasProjection(source: T3Database, version: Projection) {
  return (
    Object.values(TABLES[version]).every((name) => source.tables.has(name)) && source.tables.has("projection_projects")
  );
}

/** V2 copies the old projections and lazily imports each transcript. Until then its new message table contains
 * only the last message and last prompt. Keep the V2 metadata and read the complete legacy conversation. */
export function t3Threads(source: T3Database, version: Projection, id?: string) {
  const { threads } = TABLES[version];
  const { db, tables } = source;

  if (!hasProjection(source, version)) return [];
  const v2 = version === "v2";

  const legacy =
    v2 && tables.has("orchestration_v2_legacy_imports") && tables.has(TABLES.v1.messages)
      ? "EXISTS (SELECT 1 FROM orchestration_v2_legacy_imports l WHERE l.thread_id=t.thread_id AND l.transcript_imported_at IS NULL)"
      : "0";

  const columns = (table: string) =>
    db
      .query<{ name: string }, []>(`PRAGMA main.table_info(${table})`)
      .all()
      .map((c) => c.name);

  const fields = columns(threads);
  const projectDeleted = columns("projection_projects").includes("deleted_at");

  const membership =
    v2 && fields.includes("fork_run_ids_json")
      ? "CASE WHEN length(t.fork_run_ids_json) > 1048576 THEN 'invalid' ELSE t.fork_run_ids_json END"
      : "NULL";

  const field = (name: string, v1: string) => (v2 ? `json_extract(t.payload_json,'$.${name}')` : v1);

  const sql = `SELECT t.thread_id AS id, t.title,
      coalesce(nullif(${field("worktreePath", "t.worktree_path")},''), p.workspace_root,'') AS cwd,
      coalesce(${field("branch", "t.branch")},'') AS branch,
      coalesce(${field("lineage.parentThreadId", "NULL")},'') AS parent,
      (${field("lineage.relationshipToParent", "NULL")} IS 'subagent') AS subagent,
      t.project_id AS project, (p.project_id IS NOT NULL ${projectDeleted ? "AND p.deleted_at IS NULL" : ""}) AS accessibleProject,
      coalesce(${field("forkedFrom.type", "NULL")}, CASE WHEN ${field("lineage.relationshipToParent", "NULL")}='fork' THEN 'unknown' ELSE '' END) AS forkType,
      coalesce(${field("forkedFrom.threadId", "NULL")},'') AS forkParent,
      coalesce(${field("forkedFrom.runId", "NULL")},'') AS forkRun,
      ${membership} AS forkRuns, ${field("lineage.sideChat", "NULL")} IS 1 AS sideChat,
      ${field("historyOrigin", "NULL")} IS 'v1_import' AS legacyHistory,
      t.created_at AS created,t.updated_at AS updated, (t.deleted_at IS NOT NULL ${projectDeleted ? "OR p.deleted_at IS NOT NULL" : ""}) AS deleted,
      ${fields.includes("archived_at") ? "t.archived_at IS NOT NULL" : "0"} AS archived, ${legacy} AS legacy
    FROM ${threads} t LEFT JOIN projection_projects p ON p.project_id=t.project_id`;

  if (id !== undefined) return db.query<T3Thread, [string]>(sql + " WHERE t.thread_id=?").all(id);

  return db.query<T3Thread, []>(sql).iterate();
}

export function t3LocalMessages(source: T3Database, version: Projection, thread: T3Thread) {
  const v2 = version === "v2" && !thread.legacy;
  const { messages } = TABLES[v2 ? "v2" : "v1"];
  const column = v2 ? "payload_json" : "text";
  const text = v2 ? "json_extract(payload_json,'$.text')" : "text";

  const visible =
    v2 &&
    source.tables.has("orchestration_v2_projection_runs") &&
    source.tables.has("orchestration_v2_projection_turn_items")
      ? `AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
        WHERE r.run_id=m.run_id AND r.thread_id=m.thread_id AND (r.status='rolled_back' OR (
          m.role='user' AND (r.status='queued' OR (r.status='cancelled' AND json_extract(r.payload_json,'$.startedAt') IS NULL))
          AND EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items i WHERE i.thread_id=m.thread_id
            AND i.run_id=m.run_id AND i.type='user_message' AND json_extract(i.payload_json,'$.messageId')=m.message_id
            AND json_extract(i.payload_json,'$.inputIntent')='queued_turn'))))`
      : "";

  const sql = `SELECT json_array('local',message_id) AS id,role,
      CASE WHEN length(CAST(${column} AS BLOB)) <= 16777216 THEN ${text} END AS text,
      created_at AS created,updated_at AS updated,${v2 ? "streaming" : "is_streaming"} AS streaming
    FROM ${messages} m WHERE thread_id=? AND role IN ('user','assistant') ${visible}
    ORDER BY created_at,message_id`;

  return source.db.query<T3Message, [string]>(sql).iterate(thread.id);
}
