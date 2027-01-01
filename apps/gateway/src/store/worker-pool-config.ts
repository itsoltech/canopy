import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { isRef, profileSecretRefs, storedProvider, type StoredEnvVar, type StoredProfile } from "./instance-config.ts";
import type { ProxyOptions } from "./proxy-records.ts";
import { isSqlite, uuidSet } from "./storage-sql.ts";

/** Lifecycle state never removes a worker from this set. */
export const poolWorkerIds = (sql: SqlClient.SqlClient) =>
  !isSqlite(sql)
    ? sql`SELECT NULL::uuid WHERE false`
    : sql`
  SELECT e.worker_id FROM worker_pool_leases l JOIN worker_enrollments e ON e.id=l.enrollment_id
  WHERE e.worker_id IS NOT NULL
  UNION SELECT worker_id FROM worker_pool_leases WHERE worker_id IS NOT NULL`;

/** Correlated with workers w. NULL means ordinary worker, '' means pool worker without a live grant. */
export const poolProfileKey = (sql: SqlClient.SqlClient) =>
  !isSqlite(sql)
    ? sql`NULL`
    : sql`CASE WHEN w.id IN (${poolWorkerIds(sql)}) THEN coalesce((
  SELECT l.provider || '/' || l.profile_id
  FROM worker_pool_leases l JOIN worker_enrollments e ON e.id=l.enrollment_id
  WHERE l.worker_id=w.id AND e.worker_id=w.id AND w.archived_at IS NULL AND w.revoked_at IS NULL
    AND l.owner_user_id=w.owner_user_id AND e.owner_user_id=w.owner_user_id
    AND l.provider IN ('codex','claude') AND l.profile_id<>'native'
    AND l.state IN ('enrolling','copying','ready','stopping','starting','recovering')
), '') END`;

export function enrollmentPoolProfile(sql: SqlClient.SqlClient, enrollmentId: string, owner: string) {
  if (!isSqlite(sql)) return Effect.succeed(undefined);

  return sql<{ profile: string }>`SELECT CASE WHEN owner_user_id=${owner} AND state='enrolling' AND worker_id IS NULL
    THEN coalesce(provider || '/' || profile_id,'') ELSE '' END AS profile
    FROM worker_pool_leases WHERE enrollment_id=${enrollmentId}`.pipe(Effect.map((rows) => rows[0]?.profile));
}

interface PoolEndpoint {
  harness: "claude" | "codex";
  id: string;
  label: string;
  env: StoredEnvVar[];
  base_url: string;
  secret_id: string;
  codex: ProxyOptions;
}

/** Never merge a worker assignment, local CLI settings or a cached WorkerConfig into a pool grant. */
export function poolWorkerConfig(sql: SqlClient.SqlClient, owner: string | null, key: string) {
  return Effect.gen(function* () {
    const disabled = { cliUpdateCheckMinutes: 0, profiles: [] };

    if (!key || !owner) return disabled;

    const [endpoint] = yield* sql<PoolEndpoint>`
      SELECT i.harness,i.id,i.label,i.env,p.base_url,p.secret_id,p.codex
      FROM provider_instances i JOIN proxies p ON p.id=i.proxy_id
      WHERE i.harness IN ('claude','codex') AND i.harness || '/' || i.id = ${key}
        AND i.kind='endpoint' AND i.id<>'native' AND i.created_by=${owner}
        AND p.owner_user_id=${owner} AND p.secret_id IS NOT NULL AND p.worker_scoped=false
        AND (p.kind='cliproxyapi' OR p.kind='openai' AND i.harness='codex' OR p.kind='anthropic' AND i.harness='claude')`.pipe(
      Effect.map(jsonRows(sql, "env", "codex")),
    );

    if (!endpoint || endpoint.env.some((v) => !!v.secret !== isRef(v.value))) return disabled;

    const { harness, id } = endpoint;

    const profile: StoredProfile = {
      id,
      kind: "PROVIDER_PROFILE_KIND_CLIPROXYAPI",
      providers: [storedProvider(harness)],
      baseUrl: endpoint.base_url,
      apiKey: { secretRef: endpoint.secret_id },
      displayName: endpoint.label,
      env: endpoint.env.map(({ name, value, secret }) => (secret ? { name, value, secret } : { name, value })),
      ...(harness === "codex" && { proxyCodex: endpoint.codex }),
    };

    const profiles = [profile];
    const refs = profileSecretRefs(profiles);
    const owned = yield* sql`SELECT id FROM secrets WHERE owner_user_id=${owner} AND id IN (${uuidSet(sql, refs)})`;

    if (owned.length !== refs.length) return disabled;

    // Without a disabled stub the worker synthesizes a native profile for every enabled harness.
    profiles.push({
      id: "native",
      kind: "PROVIDER_PROFILE_KIND_NATIVE",
      providers: [storedProvider(harness)],
      disabled: true,
    });

    return {
      cliUpdateCheckMinutes: 0,
      [harness]: { enabled: true, deviceLogin: "DEVICE_LOGIN_NONE" },
      profiles,
    };
  });
}
