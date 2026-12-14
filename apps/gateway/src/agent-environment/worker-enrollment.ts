import { jsonRows, wallTime } from "../sql-values.ts";
import { rowLock, databaseNow } from "../store/storage-sql.ts";
import type { HostInfo } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore, InstanceStore } from "../store/index.ts";
import type { EnrollmentRow } from "../store/worker-enrollments.ts";
import { enrollmentPoolProfile, poolWorkerConfig } from "../store/worker-pool-config.ts";
import { enrollTags } from "./enrollment.ts";

/**
 * Spend an enrollment token on a new worker with its host, tags and default configuration. Undefined when the
 * token is invalid, expired, revoked or already used.
 */
export function redeemEnrollment(tokenHash: string, host: HostInfo) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        // UPDATE takes the row lock and rechecks eligibility after concurrent exchange/revoke.
        const rows = yield* sql<
          EnrollmentRow & { owner_user_id: string; tags: string[] }
        >`SELECT * FROM worker_enrollments
          WHERE token_hash = ${tokenHash} AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${databaseNow(sql)} ${rowLock(sql)}`.pipe(
          Effect.map(jsonRows(sql, "tags")),
        );

        const row = rows[0];

        if (!row) return undefined;

        // Check expiry again after taking the lock (clock_timestamp is not transaction-start time).
        const eligible =
          yield* sql`SELECT id FROM worker_enrollments WHERE id = ${row.id} AND expires_at > ${wallTime(sql)}`;

        if (!eligible.length) return undefined;

        const poolKey = yield* enrollmentPoolProfile(sql, row.id, row.owner_user_id);
        const pool = poolKey !== undefined;

        if (pool && !(yield* poolWorkerConfig(sql, row.owner_user_id, poolKey)).profiles.length) return undefined;

        const { workerId, credential } = yield* GatewayStore.use((s) =>
          s.addWorker({ name: row.name, ownerUserId: row.owner_user_id }),
        );

        yield* sql`UPDATE workers SET os = ${host.os}, arch = ${host.arch}, capabilities = ${JSON.stringify({ hostname: host.hostname })} WHERE id = ${workerId}`;

        if (!pool) yield* enrollTags(sql, row.owner_user_id, workerId, row.tags);
        yield* GatewayStore.use((s) =>
          s.setWorkerConfig(
            workerId,
            pool
              ? {}
              : {
                  claude: { enabled: true },
                  codex: { enabled: true },
                  grok: { enabled: true },
                  antigravity: { enabled: true },
                },
            row.owner_user_id,
          ),
        );

        const updated =
          yield* sql<EnrollmentRow>`UPDATE worker_enrollments SET used_at = ${wallTime(sql)}, worker_id = ${workerId}
          WHERE id = ${row.id} RETURNING id, name, expires_at, used_at, revoked_at, worker_id`;

        // The redemption trigger binds the lease to this worker before the first profile sync.
        yield* InstanceStore.use((s) => s.sync(row.owner_user_id, [workerId]));

        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${row.owner_user_id}, 'worker.enroll', 'worker', ${workerId})`;

        return { workerId, credential, enrollment: updated[0]! };
      }),
    );
  });
}
