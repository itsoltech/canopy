import { SQL } from "bun";
import { Effect } from "effect";
import { migrations } from "../migrations/index.ts";
import { POSTGRES_BASELINE_MIGRATION } from "../sqlite-schema/index.ts";
import { checkSourceCatalog, identifier, ImportError } from "./catalog.ts";
import { verifyLegacyRole } from "./legacy-role.ts";

export interface PostgresImportOptions {
  postgresUrl: string;
  sqlitePath: string;
  /** Original runtime login when an owner credential is importing on its behalf. */
  legacyRuntimeRole?: string;
  /** Bootstrap binds its durable installation intent to both the receipt and PostgreSQL fence. */
  operationId?: string;
  /** Only invoked for a nonempty verified prefix of Canopy's PG migration history, under the runtime lock. */
  prepareSource?: () => Promise<void>;
  /** A source predating the relocation lock must be isolated by the owner of the old gateway process. */
  isolatedLegacySource?: boolean;
}

async function checkHistory(source: SQL) {
  const [present] = await source<{ ok: boolean }[]>`SELECT to_regclass('public.schema_migrations') IS NOT NULL AND
    to_regclass('public.threads') IS NOT NULL AND to_regclass('public.users') IS NOT NULL AND
    to_regclass('public.thread_events') IS NOT NULL AS ok`;

  if (!present?.ok) throw new ImportError("Source is not a migrated Canopy PostgreSQL database");

  const history = await source<{ migration_id: number; name: string }[]>`
    SELECT migration_id,name FROM public.schema_migrations ORDER BY migration_id`;

  const expected = await Effect.runPromise(migrations);

  if (
    !history.length ||
    history.length > expected.length ||
    expected.at(-1)?.[0] !== POSTGRES_BASELINE_MIGRATION ||
    history.some((row, i) => row.migration_id !== expected[i]?.[0] || row.name !== expected[i]?.[1])
  )
    throw new ImportError("Unexpected Canopy PostgreSQL migration history");

  return history.at(-1)!.migration_id;
}

async function pinCatalog(session: SQL) {
  // Inspect resolution using the configured role, database and connection URL before pinning the
  // catalog. A migrated public schema can be present even while the old gateway serves another one.
  const [path] = await session<{ setting: string; source: string }[]>`
    SELECT setting,source FROM pg_catalog.pg_settings WHERE name OPERATOR(pg_catalog.=) 'search_path'`;

  const [resolution] = await session<{ first_schema: string | null; visible: boolean | null }[]>`
    SELECT pg_catalog.current_schema() AS first_schema,
      pg_catalog.bool_and(pg_catalog.pg_table_is_visible(c.oid)) AS visible
    FROM pg_catalog.pg_class c WHERE c.relnamespace OPERATOR(pg_catalog.=) 'public'::pg_catalog.regnamespace
      AND c.relkind OPERATOR(pg_catalog.=) ANY('{r,p,f,m,v,S}'::pg_catalog."char"[])`;

  await session`SET search_path=pg_catalog`;

  if (resolution?.visible === false)
    throw new ImportError("The configured PostgreSQL search path does not resolve the Canopy public schema");

  // Session-specific overrides on the owner cannot establish another login's cluster default.
  const serverDefault =
    path && ["default", "environment variable", "configuration file", "command line", "override"].includes(path.source)
      ? path.setting
      : undefined;

  return { firstSchema: resolution?.first_schema, serverDefault };
}

async function maintenanceLocks(guard: SQL) {
  // The old gateway takes the shared runtime lock during startup, checks gateway_relocation_fence,
  // and holds the lock until its services and pool close. These names also exclude restore and relocation.
  const [locks] = await guard<{ ok: boolean }[]>`SELECT
    pg_try_advisory_lock(hashtextextended('canopy.gateway_migration.restore',0))
    AND pg_try_advisory_lock(hashtextextended('canopy.gateway_relocation.operator',0))
    AND pg_try_advisory_lock(hashtextextended('canopy.gateway_relocation.runtime',0)) AS ok`;

  if (!locks?.ok) throw new ImportError("PostgreSQL gateway or relocation is active; retry after it has stopped");
}

async function requireOffline(guard: SQL, snapshotPid: number) {
  // PG17 masks backend_type for an ordinary owner. A worker in vacuum/analyze
  // progress has no login OID. User-issued VACUUM and ANALYZE always have one.
  const deadline = performance.now() + 1_000;

  for (;;) {
    await guard`SELECT pg_stat_clear_snapshot()`;

    const [state] = await guard<{ pending: boolean; client: boolean; prepared: boolean }[]>`
      WITH sessions AS (
        SELECT CASE WHEN backend_type='autovacuum worker' THEN 'maintenance'
          WHEN backend_type IS NOT NULL OR usesysid IS NOT NULL THEN 'client'
          WHEN EXISTS (SELECT FROM pg_stat_progress_vacuum p WHERE p.pid=a.pid AND p.datid=a.datid
            UNION ALL SELECT FROM pg_stat_progress_analyze p WHERE p.pid=a.pid AND p.datid=a.datid) THEN 'maintenance'
          ELSE 'unidentified' END AS kind
        FROM pg_stat_activity a WHERE a.datid=(SELECT oid FROM pg_database WHERE datname=current_database())
          AND a.pid NOT IN (pg_backend_pid(),${snapshotPid}))
      SELECT EXISTS(SELECT FROM sessions WHERE kind='unidentified') AS pending,
        EXISTS(SELECT FROM sessions WHERE kind='client') AS client,
        EXISTS(SELECT FROM pg_prepared_xacts WHERE database=current_database()) AS prepared`;

    if (!state || state.client || state.prepared) break;

    if (!state.pending) return;

    // The launcher registers a worker before progress starts, and clears progress between tables.
    // Unknown background processes remain blockers unless the server identifies them or they leave.
    if (performance.now() >= deadline) break;
    await Bun.sleep(50);
  }

  throw new ImportError("PostgreSQL has other clients or prepared transactions; retry when offline");
}

async function currentFence(guard: SQL) {
  return guard<
    { operation_id: string; state: string }[]
  >`SELECT operation_id::text,state FROM public.gateway_relocation_fence`;
}

export async function withImportSource(
  options: PostgresImportOptions,
  action: (guard: SQL, reader: SQL, identity: string) => Promise<void>,
) {
  const url = new URL(options.postgresUrl);

  if (!["postgresql:", "postgres:"].includes(url.protocol))
    throw new ImportError("Import requires a PostgreSQL source");

  const pool = new SQL(url, {
    adapter: "postgres",
    max: 2,
    idleTimeout: 0,
    prepare: false,
    connection: {
      client_encoding: "UTF8",
      timezone: "UTC",
      DateStyle: "ISO, YMD",
      row_security: "off",
      client_min_messages: "error",
      application_name: "canopy-sqlite-import",
    },
  });

  try {
    using guard = await pool.reserve();
    using reader = await pool.reserve();
    const { firstSchema: migrationSchema, serverDefault } = await pinCatalog(guard);
    await pinCatalog(reader);
    const [backend] = await reader<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;

    if (!backend) throw new ImportError("Could not establish a PostgreSQL snapshot connection");
    await maintenanceLocks(guard);

    if (options.legacyRuntimeRole) await verifyLegacyRole(guard, options.legacyRuntimeRole, serverDefault);
    await requireOffline(guard, backend.pid);
    const version = await checkHistory(guard);

    if (version < POSTGRES_BASELINE_MIGRATION) {
      if (migrationSchema !== "public")
        throw new ImportError("Legacy PostgreSQL migrations require public as the configured creation schema");

      if (!options.prepareSource || (version < 188 && !options.isolatedLegacySource))
        throw new ImportError("Legacy source needs an offline Canopy schema upgrade before importing");

      if (version >= 188 && (await currentFence(guard)).length)
        throw new ImportError("Legacy PostgreSQL source is fenced by another relocation");
      await checkSourceCatalog(guard, version);
      await options.prepareSource();

      if ((await checkHistory(guard)) !== POSTGRES_BASELINE_MIGRATION)
        throw new ImportError("Legacy Canopy schema upgrade did not reach the SQLite import baseline");
      await requireOffline(guard, backend.pid);
    }

    const [privileges] = await guard<{ ok: boolean }[]>`SELECT
      has_table_privilege('public.gateway_relocation_fence','INSERT')
      AND current_setting('transaction_read_only') = 'off' AS ok`;

    if (!privileges?.ok) throw new ImportError("PostgreSQL import requires authority to fence the old Canopy gateway");

    const [row] = await guard<{ identity: string }[]>`
      SELECT encode(sha256(convert_to(json_build_array(current_database(),
        (SELECT oid::text FROM pg_database WHERE datname=current_database()),
        (SELECT created_at::text FROM public.schema_migrations WHERE migration_id=1),
        (SELECT node_id FROM public.computer_identity),
        CASE WHEN has_function_privilege('pg_catalog.pg_control_system()','EXECUTE')
          THEN (SELECT system_identifier::text FROM pg_control_system()) END)::text,'UTF8')), 'hex') AS identity`;

    if (!row) throw new ImportError("Missing PostgreSQL source identity");
    await action(guard, reader, row.identity);
  } finally {
    await pool.close();
  }
}

export async function fencedSnapshot(
  guard: SQL,
  reader: SQL,
  tables: string[],
  operation: string,
  copy: (snapshot: SQL) => Promise<void>,
) {
  const [backend] = await reader<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;

  if (!backend) throw new ImportError("Could not establish a PostgreSQL snapshot connection");
  await guard.begin(async (lock) => {
    await lock`SET LOCAL synchronous_commit=on`;
    // This transaction holds the table locks BEFORE the other connection creates its MVCC snapshot.
    // Queue briefly so PostgreSQL's lock manager can let a normal conflicting autovacuum yield.
    // A worker preventing wraparound may need longer. Never take a snapshot without all the locks.
    await requireOffline(lock, backend.pid);
    await lock`SET LOCAL lock_timeout='10s'`;

    try {
      await lock.unsafe(
        `LOCK TABLE ${tables.map((n) => "public." + identifier(n)).join(",")} IN SHARE ROW EXCLUSIVE MODE`,
      );
    } catch (error) {
      if (error instanceof SQL.PostgresError && error.errno === "55P03")
        throw new ImportError(
          "PostgreSQL tables are still busy; retry when maintenance or other writers have finished",
        );
      throw error;
    }

    await lock`SET LOCAL lock_timeout TO DEFAULT`;
    await requireOffline(lock, backend.pid);
    const fences = await currentFence(lock);

    if (fences.some((f) => f.operation_id !== operation || f.state !== "committed"))
      throw new ImportError("PostgreSQL source belongs to a different relocation");
    await reader.begin("ISOLATION LEVEL REPEATABLE READ READ ONLY", async (snapshot) => {
      if ((await checkHistory(snapshot)) !== POSTGRES_BASELINE_MIGRATION)
        throw new ImportError("PostgreSQL baseline changed");
      await copy(snapshot);
    });
    await requireOffline(lock, backend.pid);

    if (!fences.length)
      await lock`INSERT INTO public.gateway_relocation_fence(operation_id,state) VALUES(${operation}::uuid,'committed')`;
  });
}
