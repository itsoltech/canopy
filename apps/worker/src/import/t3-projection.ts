import type { T3Database } from "./t3-database.ts";

export type Projection = "v2" | "v1";

const TABLES = {
  v1: { threads: "projection_threads", messages: "projection_thread_messages" },
  v2: { threads: "orchestration_v2_projection_threads", messages: "orchestration_v2_projection_messages" },
};

export interface T3Thread {
  id: string;
  title: string;
  worktree: string;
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
  archived: string | null;
  snoozedUntil: string | null;
  instance: string;
  driver: string;
  driverInstance: string;
  modelInstance: string;
  model: string;
  deleted: number;
  legacy: number;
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
  const column = (name: string) => (fields.includes(name) ? `t.${name}` : "NULL");
  const sessionTable = v2 ? "orchestration_v2_projection_provider_threads" : "projection_thread_sessions";
  const sessions = tables.has(sessionTable) ? columns(sessionTable) : [];

  const joinSession =
    sessions.includes("thread_id") &&
    (!v2 || (fields.includes("active_provider_thread_id") && sessions.includes("provider_thread_id")))
      ? `LEFT JOIN ${sessionTable} s ON s.thread_id=t.thread_id${v2 ? " AND s.provider_thread_id=t.active_provider_thread_id" : ""}`
      : "";

  const sessionField = (name: string) => (joinSession && sessions.includes(name) ? `s.${name}` : "NULL");
  const driver = v2 ? sessionField("driver") : sessionField("provider_name");
  const driverInstance = `coalesce(${sessionField("provider_instance_id")},${driver},'')`;

  // Pre-migration v1 stores only a model on the thread. Its session, when present, identifies the driver.
  const selection = v2 ? field("modelSelection", "NULL") : column("model_selection_json");

  const chosen = (name: string) => `CASE WHEN json_valid(${selection}) THEN json_extract(${selection},'$.${name}') END`;

  const modelInstance = `coalesce(${chosen("instanceId")},${chosen("provider")},'')`;

  const instance = v2
    ? `coalesce(${field("providerInstanceId", "NULL")},${column("provider_instance_id")},${column("default_provider")},${modelInstance})`
    : `coalesce(nullif(${modelInstance},''),${driverInstance})`;

  const sql = `SELECT t.thread_id AS id, t.title,
      coalesce(${field("worktreePath", "t.worktree_path")},'') AS worktree,
      coalesce(${field("branch", "t.branch")},'') AS branch,
      ${instance} AS instance, ${modelInstance} AS modelInstance,
      coalesce(${driver},'') AS driver, ${driverInstance} AS driverInstance,
      ${field("snoozedUntil", column("snoozed_until"))} AS snoozedUntil,
      coalesce(${chosen("model")},${column("model")},'') AS model,
      coalesce(${field("lineage.parentThreadId", "NULL")},'') AS parent,
      (${field("lineage.relationshipToParent", "NULL")} IS 'subagent') AS subagent,
      t.project_id AS project, (p.project_id IS NOT NULL ${projectDeleted ? "AND p.deleted_at IS NULL" : ""}) AS accessibleProject,
      coalesce(${field("forkedFrom.type", "NULL")}, CASE WHEN ${field("lineage.relationshipToParent", "NULL")}='fork' THEN 'unknown' ELSE '' END) AS forkType,
      coalesce(${field("forkedFrom.threadId", "NULL")},'') AS forkParent,
      coalesce(${field("forkedFrom.runId", "NULL")},'') AS forkRun,
      ${membership} AS forkRuns, ${field("lineage.sideChat", "NULL")} IS 1 AS sideChat,
      ${field("historyOrigin", "NULL")} IS 'v1_import' AS legacyHistory,
      t.created_at AS created,t.updated_at AS updated, (t.deleted_at IS NOT NULL ${projectDeleted ? "OR p.deleted_at IS NOT NULL" : ""}) AS deleted,
      ${fields.includes("archived_at") ? "t.archived_at" : field("archivedAt", "NULL")} AS archived, ${legacy} AS legacy
    FROM ${threads} t LEFT JOIN projection_projects p ON p.project_id=t.project_id ${joinSession}`;

  if (id !== undefined) return db.query<T3Thread, [string]>(sql + " WHERE t.thread_id=?").all(id);

  return db.query<T3Thread, []>(sql).iterate();
}
