import { databaseNow, isSqlite, secondsFromNow } from "../store/storage-sql.ts";
import { ownerModule } from "../store/module-access.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { z } from "zod";

/** Statuses that a runner continues after a restart. */
export const OPEN_STATUSES = ["queued", "copying", "finishing", "waiting"] as const;

export type JobStatus = (typeof OPEN_STATUSES)[number] | "completed" | "failed" | "cancelled";

const hashes = z.union([
  z.array(z.string()),
  z.string().transform((json) => z.array(z.string()).parse(JSON.parse(json))),
]);

const rowSchema = z.object({
  id: z.string(),
  source_ref: z.string(),
  target_ref: z.string(),
  project_ref: z.string(),
  parent_path: z.string(),
  name: z.string(),
  target_name: z.string(),
  ignored_hashes: hashes,
  secret_hashes: hashes,
  status: z.enum([...OPEN_STATUSES, "completed", "failed", "cancelled"]),
  bytes: z.coerce.bigint(),
  total_bytes: z.coerce.bigint(),
  files: z.number(),
  total_files: z.number(),
  skipped: z.number(),
  workspace_ref: z.string(),
  error: z.string(),
  created_ms: z.coerce.number(),
  updated_ms: z.coerce.number(),
});

export type JobRow = z.infer<typeof rowSchema>;

export interface NewJob {
  id: string;
  sourceRef: string;
  targetRef: string;
  projectRef: string;
  parentPath: string;
  name: string;
  targetName: string;
  ignoredHashes: string[];
  secretHashes: string[];
}

export interface JobProgress {
  bytes: bigint;
  totalBytes: bigint;
  files: number;
  totalFiles: number;
  skipped: number;
}

function columns(sql: SqlClient.SqlClient) {
  const millis = (column: "created_at" | "updated_at") =>
    isSqlite(sql)
      ? sql`CAST(round(unixepoch(${sql(column)},'subsec')*1000) AS INTEGER)`
      : sql`CAST(extract(epoch from ${sql(column)})*1000 AS bigint)`;

  return sql`id,source_ref,target_ref,project_ref,parent_path,name,target_name,ignored_hashes,secret_hashes,status,
    CAST(bytes AS TEXT) AS bytes,CAST(total_bytes AS TEXT) AS total_bytes,files,total_files,skipped,workspace_ref,error,
    ${millis("created_at")} AS created_ms,${millis("updated_at")} AS updated_ms`;
}

type Run = <A, E>(use: (sql: SqlClient.SqlClient) => Effect.Effect<A, E>) => Promise<A>;

/** Every query is scoped to the gateway's owner; another owner's job is simply not found. */
export class CopyJobStore {
  constructor(
    private readonly run: Run,
    private readonly owner: () => string,
  ) {}

  /** Returns whether this call created the job; a job with the same id already stored stays as it is. */
  async insert(job: NewJob) {
    const rows = await this.run(
      (sql) => sql`
      INSERT INTO workspace_copy_jobs (id, owner_user_id, source_ref, target_ref, project_ref, parent_path, name,
        target_name, ignored_hashes, secret_hashes)
      VALUES (${job.id}, ${this.owner()}, ${job.sourceRef}, ${job.targetRef}, ${job.projectRef},
        ${job.parentPath}, ${job.name}, ${job.targetName}, ${JSON.stringify(job.ignoredHashes)},
        ${JSON.stringify(job.secretHashes)})
      ON CONFLICT (id) DO NOTHING
      RETURNING id`,
    );

    return rows.length > 0;
  }

  async get(id: string): Promise<JobRow | undefined> {
    if (!z.uuid().safeParse(id).success) return undefined;

    const rows = await this.run(
      (sql) => sql`SELECT ${columns(sql)} FROM workspace_copy_jobs WHERE id=${id} AND owner_user_id=${this.owner()}`,
    );

    return rows[0] ? rowSchema.parse(rows[0]) : undefined;
  }

  /** Open jobs first, then the finished ones of the last day; at most 50. */
  async list(): Promise<JobRow[]> {
    const rows = await this.run(
      (sql) => sql`
      SELECT ${columns(sql)} FROM workspace_copy_jobs
       WHERE owner_user_id=${this.owner()}
         AND (status IN ('queued','copying','finishing','waiting','failed') OR updated_at > ${secondsFromNow(sql, -86400)})
       ORDER BY created_at DESC LIMIT 50`,
    );

    return rows.map((row) => rowSchema.parse(row));
  }

  async open(queuedOnly = false): Promise<JobRow[]> {
    const rows = await this.run(
      (sql) => sql`
      SELECT ${columns(sql)} FROM workspace_copy_jobs
       WHERE owner_user_id=${this.owner()} AND status IN ('queued','copying','finishing','waiting')
         AND (NOT ${queuedOnly} OR status='queued')
       ORDER BY created_at`,
    );

    return rows.map((row) => rowSchema.parse(row));
  }

  /** A status change that only applies from `from` (when given); returns whether it applied. */
  async status(
    id: string,
    status: JobStatus,
    details: { error?: string; workspaceRef?: string; from?: JobStatus[] } = {},
  ) {
    const rows = await this.run(
      (sql) => sql`
      UPDATE workspace_copy_jobs SET status=${status}, error=${details.error ?? ""},
        workspace_ref=CASE WHEN ${details.workspaceRef ?? ""}='' THEN workspace_ref ELSE ${details.workspaceRef ?? ""} END,
        updated_at=${databaseNow(sql)}
       WHERE id=${id} AND owner_user_id=${this.owner()}
         AND (${status} <> 'copying' OR ${ownerModule(sql, this.owner(), "threads")})
         ${details.from ? sql`AND ${sql.in("status", details.from)}` : sql``}
       RETURNING id`,
    );

    return rows.length > 0;
  }

  async progress(id: string, progress: JobProgress) {
    await this.run(
      (sql) => sql`
      UPDATE workspace_copy_jobs SET bytes=${progress.bytes.toString()},
        total_bytes=${progress.totalBytes.toString()}, files=${progress.files}, total_files=${progress.totalFiles},
        skipped=${progress.skipped}, updated_at=${databaseNow(sql)}
       WHERE id=${id} AND owner_user_id=${this.owner()}`,
    );
  }

  async remove(id: string) {
    const rows = await this.run(
      (sql) => sql`
      DELETE FROM workspace_copy_jobs WHERE id=${id} AND owner_user_id=${this.owner()}
        AND status IN ('completed','failed','cancelled') RETURNING id`,
    );

    return rows.length > 0;
  }

  /** Finished jobs are kept a week for the record; the list shows a day of them. */
  async prune() {
    await this.run(
      (sql) => sql`
      DELETE FROM workspace_copy_jobs WHERE owner_user_id=${this.owner()}
        AND status IN ('completed','cancelled') AND updated_at < ${secondsFromNow(sql, -604800)}`,
    );
  }
}

/** The client message: the row, with the live current file of a running job. */
export function jobMessage(row: JobRow, currentFile = "") {
  return create(ui.WorkspaceCopyJobSchema, {
    id: row.id,
    sourceRef: row.source_ref,
    targetRef: row.target_ref,
    projectRef: row.project_ref,
    name: row.name,
    targetName: row.target_name,
    parentPath: row.parent_path,
    status: row.status,
    progress: {
      bytes: row.bytes,
      totalBytes: row.total_bytes,
      files: row.files,
      totalFiles: row.total_files,
      currentFile,
      status: row.status,
      workspaceRef: row.workspace_ref,
      skipped: row.skipped,
    },
    error: row.error,
    createdMs: BigInt(row.created_ms),
    updatedMs: BigInt(row.updated_ms),
  });
}
