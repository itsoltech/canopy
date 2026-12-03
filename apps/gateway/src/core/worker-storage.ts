import { runDatabase } from "../database-runner.ts";
import { isSqlite, textSet } from "../store/storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { sqliteStorageBindings } from "./worker-storage-bindings.ts";
import {
  ACP_THREADS_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
  THREAD_PROVIDER_SWITCH_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { harnessOf, providerOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ThreadStorageCleanupReply } from "@canopy/contracts";
import type { GatewayCore } from "./core.ts";
import { coreState } from "./core-context.ts";
import type { WorkerConnection } from "../worker-link/index.ts";

/** Only the authoritative, permanently purged source may release its exact local scope. */
export const purgedWorkerStorage = (
  owner: string,
  worker: string,
  completed: readonly string[],
  deferred: readonly string[] = [],
  supportsAntigravity = true,
  supportsSwitch = true,
  supportsAcp = true,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const sqlite = isSqlite(sql);

    // Heartbeats on a fresh or never-purged database can skip scanning all historical bindings.
    if (
      sqlite &&
      !(yield* sql`SELECT 1 FROM threads WHERE owner_user_id=${owner} AND purge_completed_at IS NOT NULL
      AND moved_to IS NULL AND (worker_id=${worker} OR id IN (
        SELECT f.value FROM thread_transfers_committed_family f JOIN thread_transfers x ON x.id=f.id
        WHERE ${worker} IN (x.source_worker_id,x.target_worker_id))) LIMIT 1`).length
    )
      return [];

    const known = sqlite
      ? sql`known AS MATERIALIZED (${sqliteStorageBindings(sql, worker, sql`t.owner_user_id=${owner} AND t.purge_completed_at IS NOT NULL AND t.moved_to IS NULL`)}),
          live_bindings AS MATERIALIZED (${sqliteStorageBindings(sql, worker, sql`t.purge_completed_at IS NULL`)})`
      : sql`known AS NOT MATERIALIZED (
        SELECT t.id,t.owner_user_id,t.moved_to,t.purge_completed_at,b.worker,b.provider,b.profile,b.session
        FROM threads t CROSS JOIN LATERAL (
          SELECT t.worker_id AS worker,t.provider,coalesce(nullif(t.provider_profile_id,''),'native') AS profile,t.provider_thread_id AS session
          UNION ALL SELECT coalesce(x.source_worker_id,t.worker_id),h.provider,h.profile,h.session FROM (
            SELECT u.provider,u.provider_profile_id AS profile,u.provider_session_id AS session,coalesce(u.started_at,u.queued_at) AS at
              FROM turns u WHERE u.thread_id=t.id AND u.provider IS NOT NULL
            UNION ALL SELECT b.provider,b.profile,b.session,s.created_at FROM thread_provider_switches s CROSS JOIN LATERAL
              (VALUES (s.source_provider,coalesce(nullif(s.source_profile_id,''),'native'),s.source_session_id),
                (s.target_provider,coalesce(nullif(s.target_profile_id,''),'native'),s.target_session_id)) b(provider,profile,session)
              WHERE s.thread_id=t.id AND s.state='completed'
            UNION ALL SELECT coalesce(h.binding->>'provider',u.provider),coalesce(h.binding->>'profileId',u.provider_profile_id),
              h.session,r.created_at FROM thread_rewinds r JOIN turns u ON u.id=r.turn_id CROSS JOIN LATERAL
              (VALUES (r.source_binding,r.source_provider_thread_id),(r.replacement_binding,r.replacement_provider_thread_id)) h(binding,session)
              WHERE r.thread_id=t.id
          ) h LEFT JOIN LATERAL (SELECT x.source_worker_id FROM thread_transfers x WHERE x.family @> ARRAY[t.id]
            AND x.state IN ('committed','done') AND x.created_at>h.at ORDER BY x.created_at LIMIT 1) x ON true
          UNION ALL SELECT b.worker,s->>'provider',coalesce(nullif(b.profile,''),'native'),s->>'providerThreadId'
            FROM thread_transfers x CROSS JOIN LATERAL jsonb_array_elements(x.sessions) s CROSS JOIN LATERAL
              (VALUES (x.source_worker_id,s->>'sourceProfileId'), (x.target_worker_id,s->>'targetProfileId')) b(worker,profile)
            WHERE x.family @> ARRAY[t.id] AND x.state IN ('committed','done') AND s->>'threadId'=t.id::text AND b.profile IS NOT NULL
        ) b WHERE t.worker_id=${worker}::uuid OR EXISTS (SELECT FROM thread_transfers x
          WHERE x.family @> ARRAY[t.id] AND x.state IN ('committed','done')
            AND ${worker}::uuid IN (x.source_worker_id,x.target_worker_id))
      )`;

    const rows = yield* sql<{ id: string; provider: string; provider_profile_id: string | null; sessions: string[] }>`
      WITH ${known}, disposed AS MATERIALIZED (
        SELECT * FROM known k WHERE k.owner_user_id=${owner} AND k.worker=${worker}
          AND k.purge_completed_at IS NOT NULL AND k.moved_to IS NULL AND k.profile IS NOT NULL
          AND (${supportsAntigravity} OR k.provider <> 'antigravity')
          AND (k.provider <> 'acp' OR (${supportsAcp} AND EXISTS(SELECT 1 FROM workers w WHERE w.id=k.worker AND w.owner_user_id=k.owner_user_id)))
          AND (${supportsSwitch} OR NOT EXISTS (SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=k.id AND s.state='completed'))
      ), profiles AS (
        SELECT DISTINCT id,provider,profile,purge_completed_at FROM disposed
        WHERE (CAST(id AS text) || ':' || provider || ':' || profile) NOT IN (${textSet(sql, [...completed, ...deferred])})
      ), batch AS (
        SELECT id,provider,profile,purge_completed_at,
          row_number() OVER (PARTITION BY id ORDER BY provider,profile) AS position FROM profiles
      )
      SELECT b.id,b.provider,b.profile AS provider_profile_id, ${sqlite ? sql`(SELECT json_group_array(DISTINCT d.session)` : sql`ARRAY(SELECT DISTINCT d.session`}
        FROM disposed d WHERE (d.id,d.provider,d.profile)=(b.id,b.provider,b.profile)
          AND nullif(d.session,'') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM ${sqlite ? sql`live_bindings` : sql`known`} live WHERE live.id<>b.id AND live.purge_completed_at IS NULL
              AND live.worker=${worker} AND (live.provider,live.session)=(d.provider,d.session))
      ) AS sessions FROM batch b WHERE position=1 ORDER BY b.purge_completed_at,b.id LIMIT 32`.pipe(
      Effect.map(jsonRows(sql, "sessions")),
    );

    return rows.map((row) => ({
      threadId: row.id,
      provider: providerOf(row.provider),
      providerProfileId: row.provider_profile_id ?? "native",
      providerThreadIds: row.sessions,
    }));
  });

export async function offerWorkerStorage(core: GatewayCore, connection: WorkerConnection) {
  if (!connection.hello.capabilities.includes("thread_storage_cleanup_v1")) return;
  const pending = connection.storageCleanupPending;

  if (pending && Date.now() - pending.sentAt < 30_000) return;

  if (pending) {
    for (const key of pending.keys.values()) connection.storageCleanupDeferred.add(key);
    connection.storageCleanupPending = undefined;
  }

  const options = core[coreState].options;

  const scopes = await runDatabase(
    options.runtime,
    purgedWorkerStorage(
      options.userId,
      connection.workerId,
      [...connection.storageCleaned],
      [...connection.storageCleanupDeferred],
      connection.hello.capabilities.includes(ANTIGRAVITY_ACP_CAPABILITY),
      connection.hello.capabilities.includes(THREAD_PROVIDER_SWITCH_CAPABILITY),
      connection.hello.capabilities.includes(ACP_THREADS_CAPABILITY),
    ),
  );

  if (!scopes.length) {
    // A deferred batch gets one round out of the way for later candidates. If it is the only work left, retry it on
    // the next heartbeat after configuration/import ownership may have changed.
    connection.storageCleanupDeferred.clear();

    return;
  }

  if (core.link.connections.get(connection.workerId) !== connection || !connection.isOpen) return;
  const requestId = Bun.randomUUIDv7();
  connection.storageCleanupPending = {
    requestId,
    keys: new Map(scopes.map((s) => [s.threadId, `${s.threadId}:${harnessOf(s.provider)}:${s.providerProfileId}`])),
    sentAt: Date.now(),
  };
  connection.send({ case: "threadStorageCleanup", value: { requestId, scopes } });
}

export function completeWorkerStorage(connection: WorkerConnection, reply: ThreadStorageCleanupReply) {
  const pending = connection.storageCleanupPending;

  if (!pending || pending.requestId !== reply.requestId) return;
  const completed = new Set(reply.completedThreadIds);

  for (const [id, key] of pending.keys) {
    if (completed.has(id)) {
      connection.storageCleaned.add(key);
      connection.storageCleanupDeferred.delete(key);
    } else connection.storageCleanupDeferred.add(key);
  }

  connection.storageCleanupPending = undefined;
}
