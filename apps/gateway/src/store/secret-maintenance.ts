import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { wallTime } from "../sql-values.ts";
import { databaseNow } from "./storage-sql.ts";

export function manualSecretExpiry(sql: SqlClient.SqlClient) {
  return sql`s.status IN ('saved','pending') AND (
    (s.status='saved' AND s.expires_at<=${databaseNow(sql)}) OR
    t.deleted_at IS NOT NULL OR t.archived_at IS NOT NULL OR t.provider='acp')`;
}

type Work = {
  kind: "expire" | "leaseExpiry" | "publish" | "decision" | "manual" | "project";
  worker_id: string | null;
};

/**
 * One read for the whole owner, including revocations from SQL triggers and interrupted replay sweeps.
 * CROSS JOIN keeps SQLite on the partial indexes even when the owner has many thousands of threads.
 * These are only wake-ups. Expiry, claims, retry delays and authorization stay with the writers.
 */
export function secretMaintenance(sql: SqlClient.SqlClient, owner: string) {
  return sql<Work>`
    SELECT 'expire' AS kind,t.worker_id FROM thread_secrets s CROSS JOIN threads t
      WHERE t.id=s.thread_id AND t.owner_user_id=${owner} AND ${manualSecretExpiry(sql)}
    UNION SELECT 'manual',t.worker_id FROM thread_secrets s CROSS JOIN threads t
      WHERE t.id=s.thread_id AND t.owner_user_id=${owner} AND s.revision>s.applied_revision AND (s.status<>'saved' OR t.provider<>'acp')
    UNION SELECT 'manual',r.worker_id FROM worker_secret_replays r CROSS JOIN workers w
      WHERE w.id=r.worker_id AND (w.owner_user_id IS NULL OR w.owner_user_id=${owner})
    UNION SELECT 'leaseExpiry',worker_id FROM project_secret_leases
      WHERE owner_user_id=${owner} AND status='saved' AND expires_at<=${wallTime(sql)}
    UNION SELECT 'project',l.worker_id FROM project_secret_leases l
      JOIN worker_connections c ON c.worker_id=l.worker_id
      WHERE l.owner_user_id=${owner} AND (l.status='saved' OR l.applied_revision<l.revision)
        AND ((l.status='saved' AND l.worker_epoch<>c.epoch) OR l.applied_revision<l.revision)
    UNION SELECT 'publish',NULL WHERE EXISTS (SELECT 1 FROM project_secret_leases
      WHERE owner_user_id=${owner} AND published_revision<revision)
    UNION SELECT 'decision',NULL WHERE EXISTS (SELECT 1 FROM project_login_decisions
      WHERE owner_user_id=${owner} AND published_revision<revision)`.pipe(
    Effect.map((rows) => {
      const manual = new Set<string>();
      const project = new Set<string>();
      const tasks = new Set<Work["kind"]>();

      for (const { kind, worker_id } of rows) {
        tasks.add(kind);

        if (!worker_id) continue;

        if (kind === "expire" || kind === "manual") manual.add(worker_id.toLowerCase());

        if (kind === "leaseExpiry" || kind === "project") project.add(worker_id.toLowerCase());
      }

      return { tasks, manual, project };
    }),
  );
}
