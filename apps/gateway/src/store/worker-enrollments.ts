import { arrayParam } from "../sql-values.ts";
import { isSqlite, rowLock, databaseNow, secondsFromNow } from "./storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export type EnrollmentRow = {
  id: string;
  name: string;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
  worker_id: string | null;
};

/** The owner's enrollments of the last day. */
export const recentEnrollments = (owner: string) =>
  SqlClient.SqlClient.use(
    (sql) => sql<EnrollmentRow>`SELECT id, name, expires_at, used_at, revoked_at, worker_id FROM worker_enrollments
          WHERE owner_user_id = ${owner} AND created_at > ${secondsFromNow(sql, -86400)} ORDER BY created_at DESC LIMIT 100`,
  );

/** A 30-minute invitation; the owner lock bounds outstanding invitations, also from several tabs at once. */
export function createEnrollment(owner: string, name: string, tokenHash: string, tags: readonly string[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`SELECT id FROM users WHERE id = ${owner} ${rowLock(sql)}`;

        const pending = yield* sql`SELECT id FROM worker_enrollments WHERE owner_user_id = ${owner}
          AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${databaseNow(sql)}`;

        if (pending.length >= 20) return yield* Effect.fail(new Error("too many pending invitations"));

        const rows =
          yield* sql<EnrollmentRow>`INSERT INTO worker_enrollments (id, owner_user_id, name, token_hash, expires_at, tags)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${name}, ${tokenHash}, ${secondsFromNow(sql, 1800)}, ${arrayParam(sql, tags, "text")})
          RETURNING id, name, expires_at, used_at, revoked_at, worker_id`;

        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, 'worker.enrollment.create', 'worker_enrollment', ${rows[0]!.id})`;

        return rows[0]!;
      }),
    );
  });
}

/** Revoke an unused enrollment; undefined when none matched. */
export function revokeEnrollment(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<EnrollmentRow>`UPDATE worker_enrollments SET revoked_at = ${databaseNow(sql)}
        WHERE id = ${id} AND owner_user_id = ${owner} AND used_at IS NULL
        RETURNING id, name, expires_at, used_at, revoked_at, worker_id`;

        if (rows[0])
          yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, 'worker.enrollment.revoke', 'worker_enrollment', ${id})`;

        return rows[0];
      }),
    );
  });
}

export const activeDockerHost = Symbol("activeDockerHost");

export type WorkerAction = "rename" | "rotate" | "revoke" | "archive";

/**
 * Apply an owner action to an active worker and return its stored id (ids match case-insensitively), or undefined
 * when the worker is missing, archived or, for rotation, revoked. Archiving a Docker host may require draining first.
 */
export function manageWorker(
  owner: string,
  workerId: string,
  action: WorkerAction,
  change: { name: string; credentialHash: string },
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<{
          id: string;
        }>`SELECT id FROM workers WHERE id = ${workerId} AND owner_user_id = ${owner} AND archived_at IS NULL ${rowLock(sql)}`;

        const stored = rows[0]?.id;

        if (!stored) return undefined;

        if (action === "rename") yield* sql`UPDATE workers SET name = ${change.name} WHERE id = ${stored}`;

        if (action === "rotate") {
          const active =
            yield* sql`UPDATE workers SET credential_hash = ${change.credentialHash} WHERE id = ${stored} AND revoked_at IS NULL RETURNING id`;

          if (!active.length) return undefined;
          yield* sql`UPDATE worker_connections SET epoch=epoch+1 WHERE worker_id=${stored}`;
        }

        if (action === "revoke")
          yield* sql`UPDATE workers SET revoked_at = coalesce(revoked_at, ${databaseNow(sql)}) WHERE id = ${stored}`;

        if (action === "archive") {
          // Keep the cleanup route for active containers. Emergency revocation stays unconditional.
          if (isSqlite(sql)) {
            const leases = yield* sql`SELECT 1 FROM worker_pool_configurations c JOIN worker_pool_leases l
              ON c.owner_user_id=l.owner_user_id AND c.pool_id=l.pool_id
              WHERE c.owner_user_id=${owner} AND json_extract(c.config,'$.settings.dockerHost')='worker'
              AND json_extract(c.config,'$.settings.workerId')=${stored}
              AND l.state NOT IN ('deleted','failed','missing') LIMIT 1`;

            if (leases.length) return activeDockerHost;
          }

          yield* sql`UPDATE workers SET archived_at = ${databaseNow(sql)}, revoked_at = coalesce(revoked_at, ${databaseNow(sql)}) WHERE id = ${stored}`;
          yield* sql`UPDATE project_workspaces SET archived_at = coalesce(archived_at, ${databaseNow(sql)}) WHERE worker_id = ${stored}`;
        }

        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${`worker.${action}`}, 'worker', ${stored})`;

        return stored;
      }),
    );
  });
}
