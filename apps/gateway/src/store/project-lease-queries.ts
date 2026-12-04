import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { CallSource } from "./agent-bus.ts";
import { rowLock } from "./storage-sql.ts";

export interface ProjectSecretWorker {
  workerId: string;
  epoch: bigint;
}

export interface ProjectSecretLease {
  id: string;
  thread_id: string;
  name: string;
  status: string;
  expires_at: Date | string;
  memory_only: boolean;
  login: boolean;
  origin: string | null;
}

export const decodeLease = <T extends ProjectSecretLease>(row: T): T => ({
  ...row,
  login: Boolean(row.login),
  memory_only: Boolean(row.memory_only),
});

export type LeaseRow = ProjectSecretLease & {
  turn_id: string;
  revision: number;
  applied_revision: number;
  current_receipt: boolean;
  file_path: string | null;
};

export function lockWorker(sql: SqlClient.SqlClient, owner: string, { workerId, epoch }: ProjectSecretWorker) {
  return sql`SELECT 1 FROM workers w JOIN worker_connections c ON c.worker_id=w.id
    WHERE c.worker_id=${workerId} AND c.epoch=${epoch}
      AND (w.owner_user_id IS NULL OR w.owner_user_id=${owner})
      AND w.revoked_at IS NULL AND w.archived_at IS NULL ${rowLock(sql, sql`FOR SHARE OF w,c`)}`;
}

export function leaseForCall(
  sql: SqlClient.SqlClient,
  owner: string,
  worker: ProjectSecretWorker,
  source: CallSource,
  id: string,
  name: string,
) {
  return sql<LeaseRow>`SELECT id,thread_id,turn_id,name,expires_at,revision,applied_revision,file_path,memory_only,login,
      origin,
      CASE WHEN status='saved' AND worker_epoch<>${worker.epoch} THEN 'revoked' ELSE status END AS status,
      coalesce(applied_epoch=${worker.epoch},false) AND EXISTS(SELECT 1 FROM worker_connections c
        WHERE c.worker_id=project_secret_leases.worker_id AND c.epoch=${worker.epoch}) AS current_receipt
    FROM project_secret_leases WHERE id=${id} AND owner_user_id=${owner}
      AND thread_id=${source.threadId} AND turn_id=${source.turnId}
      AND worker_id=${worker.workerId} AND name=${name}`.pipe(
    Effect.map(([row]) => row && { ...decodeLease(row), current_receipt: Boolean(row.current_receipt) }),
  );
}
