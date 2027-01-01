import { poolProfileKey, poolWorkerConfig } from "./worker-pool-config.ts";
import { instanceRows, assignmentRows } from "./instance-rows.ts";
import { jsonRows } from "../sql-values.ts";
import { isSqlite, rowLock, databaseNow, uuidSet } from "./storage-sql.ts";
import { acpProviderConfig } from "./acp-instances.ts";
import { ui } from "@canopy/contracts";
import { envListProblems } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import {
  acceptsInstance,
  canonicalJson,
  effectiveProfiles,
  harnessOf,
  instanceKey,
  isRef,
  profileSecretRefs,
  type AssignmentRow,
  type Harness,
  type InstanceRow,
  type SecretRef,
  type StoredEnvVar,
  type StoredRuntime,
} from "./instance-config.ts";
import { encryptSecret, SECRETS_KEY_ID } from "@canopy/db/secrets";
import { Invalid, NotFound } from "./store.ts";
import { SECRET_PREFIX, checkRuntime, toUi, type ConfigRow, type WorkerRow } from "./instance-checks.ts";
import { migrateProxies } from "./proxy-migration.ts";
import { isCredentialEnv, protectCredentialEnv } from "./credential-env.ts";
import type { ConfigJournal } from "./hooks.ts";
import { storedUserConfiguration } from "./instance-user-configuration.ts";
import { settingsFrom } from "./instance-settings.ts";

/** Instances, assignments and workers as stored, and the settings view of them. */
export function instanceReads(sql: SqlClient.SqlClient) {
  const instances = (userId?: string) =>
    sql<InstanceRow>`SELECT i.*, CAST(i.revision AS TEXT) AS revision, p.codex AS proxy_codex, p.owner_user_id AS proxy_owner
    FROM provider_instances i LEFT JOIN proxies p ON p.id = i.proxy_id
    WHERE (CAST(${userId ?? null} AS TEXT) IS NULL OR i.created_by IS NULL OR i.created_by=${userId ?? null})
      AND (CAST(${userId ?? null} AS TEXT) IS NULL OR p.owner_user_id IS NULL OR p.owner_user_id=${userId ?? null})
    ORDER BY harness, (i.id <> 'native'), i.id`.pipe(Effect.map(instanceRows(sql)));

  const assignments = (userId?: string) =>
    sql<AssignmentRow>`SELECT w.*, p.codex AS proxy_codex,
    CASE WHEN p.id IS NULL THEN w.overrides ELSE ${
      isSqlite(sql)
        ? sql`json_set(w.overrides,'$.baseUrl',p.base_url,'$.apiKey',
      json(CASE WHEN p.secret_id IS NULL THEN 'null' ELSE json_object('secretRef',p.secret_id) END))`
        : sql`w.overrides || jsonb_build_object('baseUrl', p.base_url, 'apiKey',
      CASE WHEN p.secret_id IS NULL THEN NULL ELSE jsonb_build_object('secretRef', p.secret_id::text) END)`
    } END AS overrides
    FROM provider_instance_workers w JOIN workers host ON host.id=w.worker_id LEFT JOIN proxies p ON p.id = w.proxy_id
    WHERE (CAST(${userId ?? null} AS TEXT) IS NULL OR host.owner_user_id IS NULL OR host.owner_user_id=${userId ?? null})`.pipe(
      Effect.map(assignmentRows(sql)),
    );

  const workers = (userId?: string) =>
    sql<WorkerRow>`
            SELECT w.id, w.name, w.owner_user_id, ${poolProfileKey(sql)} AS pool_key, ${
              isSqlite(sql)
                ? sql`
              json_type(w.capabilities,'$.acpAgents')='true' AS acp_agents,
              CASE WHEN json_type(w.capabilities,'$.acpCliUpdates')='true'
                AND CAST(json_extract(w.capabilities,'$.cliTools.configVersion') AS TEXT)=CAST(c.version AS TEXT)
                AND json_type(c.config,'$.acp.enabled')='true' AND coalesce(c.config->'acp'->>'deviceLogin','') NOT IN ('DEVICE_LOGIN_NONE','2')
              THEN (SELECT json_group_array(json(tool.value)) FROM json_each(w.capabilities,'$.cliTools.tools') tool
                WHERE tool.value->>'provider'='PROVIDER_ACP' AND tool.value->>'agentId' <> ''
                  AND (tool.value->>'method'='CLI_INSTALL_METHOD_ACP_REGISTRY' OR
                    (tool.value->>'updateSource'<>'' AND tool.value->>'version'<>''))) ELSE '[]' END`
                : sql`w.capabilities @> '{"acpAgents":true}'::jsonb AS acp_agents,
              CASE WHEN w.capabilities @> '{"acpCliUpdates":true}'::jsonb AND w.capabilities#>>'{cliTools,configVersion}'=c.version::text AND c.config->'acp'->>'enabled'='true'
                AND coalesce(c.config->'acp'->>'deviceLogin','') NOT IN ('DEVICE_LOGIN_NONE','2')
                THEN jsonb_path_query_array(w.capabilities,'$.cliTools.tools[*] ? (@.provider == "PROVIDER_ACP" && @.agentId != "" && (@.method == "CLI_INSTALL_METHOD_ACP_REGISTRY" || (@.updateSource != "" && @.version != "")))')
                ELSE '[]'::jsonb END`
            } AS acp_identities, CAST(c.version AS TEXT) AS version, CAST(c.applied_version AS TEXT) AS applied_version, c.applied_at, c.apply_report
              FROM workers w LEFT JOIN worker_configs c ON c.worker_id = w.id
             WHERE w.archived_at IS NULL AND w.revoked_at IS NULL
               AND (CAST(${userId ?? null} AS TEXT) IS NULL OR w.owner_user_id IS NULL OR w.owner_user_id=${userId ?? null})
             ORDER BY w.name, w.id`.pipe(
      Effect.map(jsonRows(sql, "acp_identities", "apply_report")),
      Effect.map((rows) => rows.map((row) => ({ ...row, acp_agents: Boolean(row.acp_agents) }))),
    );

  /** Threads per instance and worker (not archived). */
  const threadUse = (userId?: string) =>
    sql<{ worker_id: string; harness: Harness; id: string; count: bigint | number }>`
            SELECT worker_id, provider AS harness, coalesce(nullif(provider_profile_id, ''), 'native') AS id, count(*) AS count
              FROM threads WHERE archived_at IS NULL AND worker_id IS NOT NULL AND provider IN ('claude', 'codex', 'grok', 'antigravity', 'acp')
                AND (CAST(${userId ?? null} AS TEXT) IS NULL OR owner_user_id=${userId ?? null}) GROUP BY 1, 2, 3`;

  const lockInstance = (harness: Harness, id: string) =>
    Effect.gen(function* () {
      const rows =
        yield* sql<InstanceRow>`SELECT *, CAST(revision AS TEXT) AS revision FROM provider_instances WHERE harness = ${harness} AND id = ${id} ${rowLock(sql)}`.pipe(
          Effect.map(instanceRows(sql)),
        );

      const row = rows[0];

      if (!row) return yield* Effect.fail(new NotFound(`provider instance ${harness}/${id} not found`));

      return row;
    });

  const list = (userId?: string) =>
    Effect.gen(function* () {
      const [all, rows, workerRows, used] = [
        yield* instances(userId),
        yield* assignments(userId),
        yield* workers(userId),
        yield* threadUse(userId),
      ];

      return all.map((row) =>
        toUi(
          row,
          rows,
          workerRows.filter((w) => w.pool_key === null && acceptsInstance(row, w.owner_user_id)),
          used,
        ),
      );
    });

  const get = (harness: Harness, id: string, userId?: string) =>
    Effect.gen(function* () {
      const found = (yield* list(userId)).find((i) => harnessOf(i.harness) === harness && i.id === id);

      if (!found) return yield* Effect.fail(new NotFound(`provider instance ${harness}/${id} not found`));

      return found;
    });

  return { instances, assignments, workers, threadUse, lockInstance, list, get };
}

/** Writes shared by the changes: secrets, variables, runtime and worker assignments. */
export function instanceWrites(sql: SqlClient.SqlClient, secretsKey: Buffer, reads: InstanceReads) {
  const { workers } = reads;

  const putSecret = (userId: string, plaintext: string) =>
    Effect.gen(function* () {
      const id = Bun.randomUUIDv7();
      yield* sql`
              INSERT INTO secrets (id, owner_user_id, name, ciphertext, key_id, created_by)
              VALUES (${id}, ${userId}, ${`${SECRET_PREFIX}${id}`}, ${encryptSecret(secretsKey, plaintext)}, ${SECRETS_KEY_ID}, ${userId})`;

      return { secretRef: id } satisfies SecretRef;
    });

  /** Variables from the form: names checked like on the worker; a secret without a value keeps the previous one. */
  const envFrom = (
    userId: string,
    kind: "native" | "endpoint",
    input: readonly ui.ProfileEnvVarInput[],
    previous: readonly StoredEnvVar[],
  ) =>
    Effect.gen(function* () {
      const problem = envListProblems(
        kind,
        input.map((v) => ({ name: v.name, value: v.value ?? "" })),
      )[0];

      if (problem) return yield* Effect.fail(new Invalid(problem.message));
      const kept = new Map(previous.map((v) => [v.name, v]));
      const env: StoredEnvVar[] = [];

      for (const variable of input) {
        if (!variable.secret && !isCredentialEnv(variable.name)) {
          env.push({ name: variable.name, value: variable.value ?? "" });
          continue;
        }

        if (variable.value !== undefined) {
          env.push({ name: variable.name, secret: true, value: yield* putSecret(userId, variable.value) });
          continue;
        }

        const old = kept.get(variable.name);

        if (!old?.secret || !isRef(old.value))
          return yield* Effect.fail(new Invalid(`${variable.name}: Enter the secret value.`));
        env.push({ name: variable.name, secret: true, value: old.value });
      }

      return env;
    });

  const runtimeFrom = (harness: Harness, runtime: ui.InstanceRuntime, currentSettings: string | undefined) =>
    Effect.gen(function* () {
      const problem = checkRuntime(harness, runtime);

      if (problem) return yield* Effect.fail(new Invalid(problem));
      const stored: StoredRuntime = yield* settingsFrom(harness, runtime.settingsText, currentSettings);

      if (runtime.binaryPath.trim()) stored.binaryPath = runtime.binaryPath.trim();

      if (runtime.homePath.trim()) stored.homePath = runtime.homePath.trim();

      if (runtime.shadowHomePath.trim()) stored.shadowHomePath = runtime.shadowHomePath.trim();

      if (runtime.launchArgs.length) stored.launchArgs = [...runtime.launchArgs];

      if (runtime.ownLogin) stored.ownLogin = true;

      const policy = storedUserConfiguration(harness, runtime.userConfiguration);

      if (policy) stored.userConfiguration = policy;

      return stored;
    });

  /** Replaces the worker's assignments of an instance: all workers, or exactly the listed ones. */
  const assign = (userId: string, harness: Harness, id: string, allWorkers: boolean, workerIds: readonly string[]) =>
    Effect.gen(function* () {
      const known = new Set(
        (yield* workers(userId))
          .filter((w) => w.pool_key === null && (harness !== "acp" || w.owner_user_id === userId))
          .map((w) => w.id),
      );

      const selected = workerIds.map((id) => id.toLowerCase());
      const unknown = selected.find((w) => !known.has(w));

      if (unknown) return yield* Effect.fail(new NotFound(`worker ${unknown} not found`));
      yield* sql`UPDATE provider_instances SET all_workers = ${allWorkers}, updated_at = ${databaseNow(sql)} WHERE harness = ${harness} AND id = ${id}`;

      // All workers: no worker keeps an explicit choice. Chosen workers: on for them, off for the rest.
      yield* sql`INSERT INTO provider_instance_workers(harness,instance_id,worker_id,enabled)
        WITH members(worker) AS (${uuidSet(sql, [...known])})
        SELECT ${harness},${id},worker,CASE WHEN ${allWorkers} THEN NULL ELSE worker IN (${uuidSet(sql, selected)}) END
        FROM members WHERE true
        ON CONFLICT(harness,instance_id,worker_id) DO UPDATE SET enabled=excluded.enabled,updated_at=${databaseNow(sql)}`;
    });

  return { putSecret, envFrom, runtimeFrom, assign };
}

/** Writes the workers' effective instances into their configurations. */
/** `recordProviders` publishes the result to linked computers in the same transaction. */
export function instanceSync(
  sql: SqlClient.SqlClient,
  reads: InstanceReads,
  secretsKey: Buffer,
  recordProviders: ConfigJournal["recordProviders"],
) {
  const { instances, assignments, threadUse } = reads;

  /** Secrets of this store (and of the per-worker profiles before it) that nothing references any more. */
  const dropUnusedSecrets = (userId: string) =>
    sql`
            DELETE FROM secrets AS s
             WHERE s.owner_user_id = ${userId} AND (s.name LIKE ${`${SECRET_PREFIX}%`} OR s.name LIKE 'profile-%')
               AND NOT EXISTS (SELECT 1 FROM worker_config_secrets r WHERE r.secret_id = s.id)
               AND NOT EXISTS (SELECT 1 FROM proxies p WHERE p.secret_id = s.id OR p.management_secret_id = s.id)
               AND NOT EXISTS (
                 SELECT 1 FROM provider_instances i
                  WHERE i.api_key ->> 'secretRef' = CAST(s.id AS TEXT)
                     OR ${isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM json_each(i.env) e WHERE json_extract(e.value,'$.value.secretRef')=s.id)` : sql`i.env @> jsonb_build_array(jsonb_build_object('value', jsonb_build_object('secretRef', s.id::text)))`})
               AND NOT EXISTS (
                 SELECT 1 FROM provider_instance_workers o
                  WHERE o.overrides -> 'apiKey' ->> 'secretRef' = CAST(s.id AS TEXT)
                     OR ${isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM json_each(o.overrides,'$.env') e WHERE json_extract(e.value,'$.value.secretRef')=s.id)` : sql`o.overrides -> 'env' @> jsonb_build_array(jsonb_build_object('value', jsonb_build_object('secretRef', s.id::text)))`})`;

  const sync = (userId: string, workerIds?: readonly string[]) =>
    Effect.gen(function* () {
      yield* migrateProxies(sql, secretsKey, userId);
      yield* protectCredentialEnv(sql, secretsKey, userId);
      // Compatibility fields also serve gateway bots and linked-computer exports. Proxy is their source of truth.
      yield* sql`UPDATE provider_instances AS i SET base_url = p.base_url,
        api_key = CASE WHEN p.secret_id IS NULL THEN NULL ELSE ${isSqlite(sql) ? sql`json_object('secretRef',p.secret_id)` : sql`jsonb_build_object('secretRef',p.secret_id::text)`} END
        FROM proxies p WHERE i.proxy_id = p.id`;

      const configs = yield* sql<ConfigRow>`
        SELECT c.worker_id,c.config,CAST(c.version AS TEXT) AS version,w.owner_user_id, ${poolProfileKey(sql)} AS pool_key
          FROM worker_configs c JOIN workers w ON w.id=c.worker_id
         WHERE w.archived_at IS NULL AND w.revoked_at IS NULL
           ${workerIds ? sql`AND c.worker_id IN (${uuidSet(sql, workerIds)})` : sql``}
         ORDER BY c.worker_id ${rowLock(sql, sql`FOR UPDATE OF c`)}`.pipe(Effect.map(jsonRows(sql, "config")));

      const changed: string[] = [];

      if (configs.length > 0) {
        const all = yield* instances();
        const rows = yield* assignments();
        const used = yield* threadUse();

        for (const row of configs) {
          const usedHere = new Set(
            used.filter((u) => u.worker_id === row.worker_id).map((u) => instanceKey(u.harness, u.id)),
          );

          const pool =
            row.pool_key !== null ? yield* poolWorkerConfig(sql, row.owner_user_id, row.pool_key) : undefined;

          const profiles =
            pool?.profiles ??
            effectiveProfiles(
              all.filter(
                (i) =>
                  acceptsInstance(i, row.owner_user_id) &&
                  (!i.created_by || !row.owner_user_id || i.created_by === row.owner_user_id) &&
                  (!i.proxy_owner || !row.owner_user_id || i.proxy_owner === row.owner_user_id),
              ),
              rows.filter((a) => a.worker_id === row.worker_id),
              usedHere,
            );

          const enableAcp = profiles.some((p) => p.providers.includes("PROVIDER_ACP") && !p.disabled);
          const acp = acpProviderConfig(row.config["acp"], enableAcp);

          if (
            pool
              ? canonicalJson(row.config) === canonicalJson({ ...pool, version: String(row.version) })
              : canonicalJson(row.config.profiles ?? []) === canonicalJson(profiles) &&
                canonicalJson(row.config["acp"] ?? null) === canonicalJson(acp ?? null)
          )
            continue;
          const next = BigInt(row.version) + 1n;

          const config = pool
            ? { ...pool, version: String(next) }
            : { ...row.config, version: String(next), profiles, acp };

          yield* sql`
                  UPDATE worker_configs SET version = ${next}, config = ${JSON.stringify(config)}, updated_by = ${userId}, updated_at = ${databaseNow(sql)}
                   WHERE worker_id = ${row.worker_id}`;
          yield* sql`DELETE FROM worker_config_secrets WHERE worker_id = ${row.worker_id}`;

          const refs = profileSecretRefs(profiles);

          if (refs.length)
            yield* sql`INSERT INTO worker_config_secrets(worker_id,secret_id)
            WITH ids(ref) AS (${uuidSet(sql, refs)}) SELECT ${row.worker_id},ref FROM ids WHERE true ON CONFLICT DO NOTHING`;

          changed.push(row.worker_id);
        }
      }

      yield* dropUnusedSecrets(userId);
      // Same transaction: linked computers see the change exactly when it commits here.
      yield* recordProviders(sql);

      return changed;
    });

  return { dropUnusedSecrets, sync };
}

type InstanceReads = ReturnType<typeof instanceReads>;

export type InstanceCore = InstanceReads & ReturnType<typeof instanceWrites> & ReturnType<typeof instanceSync>;
