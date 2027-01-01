import { isSqlite, textSet, uuidSet } from "./storage-sql.ts";
import { jsonRows, timestampParam } from "../sql-values.ts";
import { sqliteStorageBindings } from "./worker-storage-bindings.ts";
import { providerOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

const PAGE_SIZE = 32;

export interface StorageCursor {
  prefix?: { at: string; id: string; count: number } | undefined;
  recent: string[];
}

// Purged rows are immutable. Keep one page of IDs outside the counted prefix so a late commit
// (including a smaller UUID at the same timestamp) need not replay the whole history.
function nextThreads(sql: SqlClient.SqlClient, owner: string, worker: string, cursor: StorageCursor) {
  return Effect.gen(function* () {
    const sqlite = isSqlite(sql);

    const relevant = sqlite
      ? sql`t.id IN (SELECT f.value FROM thread_transfers_committed_family f JOIN thread_transfers x ON x.id=f.id
          WHERE ${worker} IN (x.source_worker_id,x.target_worker_id))`
      : sql`EXISTS (SELECT FROM thread_transfers x WHERE x.family @> ARRAY[t.id] AND x.state IN ('committed','done')
          AND ${worker}::uuid IN (x.source_worker_id,x.target_worker_id))`;

    const eligible = sql`t.owner_user_id=${owner} AND t.purge_completed_at IS NOT NULL AND t.moved_to IS NULL
      AND (t.worker_id=${worker} OR ${relevant})`;

    const { prefix } = cursor;

    const through = prefix
      ? sql`(t.purge_completed_at,t.id) <= (${timestampParam(sql, prefix.at)},${prefix.id})`
      : sql`FALSE`;

    // The usual idle heartbeat reads only thread headers, never the history of provider bindings.
    const [counts] = yield* sql<{ total: string; sealed: string }>`
      SELECT CAST(count(*) AS text) AS total, CAST(count(*) FILTER (WHERE ${through}) AS text) AS sealed
      FROM threads t WHERE ${eligible}`;

    if (!counts) throw new Error("Missing worker storage counts");
    // A clock rollback behind the retained page invalidates the prefix. Replay once, as on reconnect.
    const reset = Number(counts.sealed) !== (prefix?.count ?? 0);
    const base = reset ? undefined : prefix;
    const recent = new Set(reset ? [] : cursor.recent);
    const count = base?.count ?? 0;

    if (!reset && Number(counts.total) === count + recent.size) return { cursor, ids: [] };

    const rows = yield* sql<{ id: string; at: string }>`
      SELECT t.id, CAST(t.purge_completed_at AS text) AS at FROM threads t
      WHERE ${eligible} ${base ? sql`AND NOT ${through}` : sql``}
      ORDER BY t.purge_completed_at,t.id LIMIT ${PAGE_SIZE + recent.size}`;

    const ids = rows
      .filter((row) => !recent.has(row.id))
      .slice(0, PAGE_SIZE)
      .map((row) => row.id);

    for (const id of ids) recent.add(id);

    // Seal only the oldest rows beyond the retained page. A late commit can interleave with recent IDs.
    const advance = Math.max(0, recent.size - PAGE_SIZE);
    const last = rows[advance - 1];

    for (const row of rows.slice(0, advance)) recent.delete(row.id);

    return { cursor: { prefix: last ? { ...last, count: count + advance } : base, recent: [...recent] }, ids };
  });
}

/** Only the authoritative, permanently purged source may release its exact local scope. */
export const purgedWorkerStorage = (
  owner: string,
  worker: string,
  {
    cursor = { recent: [] },
    ready,
    supportsAntigravity = true,
    supportsSwitch = true,
    supportsAcp = true,
  }: {
    cursor?: StorageCursor;
    ready?: ReadonlyMap<string, string>;
    supportsAntigravity?: boolean;
    supportsSwitch?: boolean;
    supportsAcp?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sqlite = isSqlite(sql);
    const retry = new Map<string, string>();

    for (const [key, id] of ready ?? []) {
      if (!retry.has(id)) retry.set(id, key);

      if (retry.size === PAGE_SIZE) break;
    }

    const page = retry.size ? { cursor, ids: [...retry.keys()] } : yield* nextThreads(sql, owner, worker, cursor);
    const remaining = new Map<string, string>();
    const attempted = [...retry.values()];

    if (!page.ids.length) return { cursor: page.cursor, scopes: [], remaining, attempted, exhausted: true };
    const ids = uuidSet(sql, page.ids);

    const known = sqlite
      ? sql`known AS MATERIALIZED (${sqliteStorageBindings(sql, worker, sql`t.id IN (${ids}) AND t.owner_user_id=${owner} AND t.purge_completed_at IS NOT NULL AND t.moved_to IS NULL`)}),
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

    const rows = yield* sql<{ id: string; provider: string; profile: string; sessions: string[] | null }>`
      WITH ${known}, disposed AS MATERIALIZED (
        SELECT * FROM known k WHERE k.id IN (${ids}) AND k.owner_user_id=${owner} AND k.worker=${worker}
          AND k.purge_completed_at IS NOT NULL AND k.moved_to IS NULL AND k.profile IS NOT NULL
          AND (${supportsAntigravity} OR k.provider <> 'antigravity')
          AND (k.provider <> 'acp' OR (${supportsAcp} AND EXISTS(SELECT 1 FROM workers w WHERE w.id=k.worker AND w.owner_user_id=k.owner_user_id)))
          AND (${supportsSwitch} OR NOT EXISTS (SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=k.id AND s.state='completed'))
      ), profiles AS (
        SELECT DISTINCT id,provider,profile,purge_completed_at FROM disposed
        ${retry.size ? sql`WHERE (CAST(id AS text) || ':' || provider || ':' || profile) IN (${textSet(sql, attempted)})` : sql``}
      ), batch AS (
        SELECT id,provider,profile,purge_completed_at,
          row_number() OVER (PARTITION BY id ORDER BY provider,profile) AS position FROM profiles
      )
      SELECT b.id,b.provider,b.profile, CASE WHEN b.position=1 THEN ${sqlite ? sql`(SELECT json_group_array(DISTINCT d.session)` : sql`ARRAY(SELECT DISTINCT d.session`}
        FROM disposed d WHERE (d.id,d.provider,d.profile)=(b.id,b.provider,b.profile)
          AND nullif(d.session,'') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM ${sqlite ? sql`live_bindings` : sql`known`} live WHERE live.id<>b.id AND live.purge_completed_at IS NULL
              AND live.worker=${worker} AND (live.provider,live.session)=(d.provider,d.session))
      ) END AS sessions FROM batch b ORDER BY b.purge_completed_at,b.id,b.position`.pipe(
      Effect.map(jsonRows(sql, "sessions")),
    );

    const scopes = [];

    for (const row of rows) {
      // The reply identifies only the thread. Recheck live sessions when offering each further profile.
      if (!row.sessions) remaining.set(`${row.id}:${row.provider}:${row.profile}`, row.id);
      else
        scopes.push({
          threadId: row.id,
          provider: providerOf(row.provider),
          providerProfileId: row.profile,
          providerThreadIds: row.sessions,
        });
    }

    return { cursor: page.cursor, scopes, remaining, attempted, exhausted: false };
  });
