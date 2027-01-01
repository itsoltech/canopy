import { poolProfileKey, poolWorkerConfig, poolWorkerIds } from "./worker-pool-config.ts";
import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { isCredentialEnv } from "./credential-env.ts";
import { create, fromJsonString, toJson, type JsonValue, type MessageInitShape } from "@bufbuild/protobuf";
import { ConfigAppliedSchema, WorkerConfigSchema, type ConfigApplied, type WorkerConfig } from "@canopy/contracts";
import { Effect, Option, Predicate, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, one, type Fx } from "./errors.ts";
import { decryptSecret, encryptSecret, SECRETS_KEY_ID } from "@canopy/db/secrets";
import { acpAssignments } from "./acp-instances.ts";
import {
  scopedWorkerConfig,
  storedWorkerConfig,
  type StoredProfile,
  type StoredWorkerConfig,
} from "./worker-config-json.ts";

export interface WorkerConfigStore {
  /**
   * Stores a new config version. Profile API keys are never stored inline: pass them as secret ids
   * (secretRefs: profile id -> secrets.id); they are resolved when the config is sent to the worker.
   */
  setWorkerConfig(
    workerId: string,
    config: MessageInitShape<typeof WorkerConfigSchema>,
    updatedBy: string,
    secretRefs?: Readonly<Record<string, string>>,
  ): Fx<bigint>;
  putSecret(input: { ownerUserId: string | null; name: string; plaintext: string; createdBy: string }): Fx<string>;
  workerConfig(workerId: string): Fx<WorkerConfig | undefined>;
  configApplied(workerId: string, report: ConfigApplied): Fx<void>;
}

function reference(value: Schema.Json) {
  return Predicate.hasProperty(value, "secretRef") && Predicate.isString(value.secretRef) ? value.secretRef : undefined;
}

export function workerConfigStore(sql: SqlClient.SqlClient, secretsKey: Buffer): WorkerConfigStore {
  return {
    setWorkerConfig: (workerId, config, updatedBy, secretRefs = {}) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const pool = yield* sql`SELECT 1 FROM workers WHERE id=${workerId} AND id IN (${poolWorkerIds(sql)})`;

          if (pool.length) return yield* Effect.fail(new Invalid("A pool worker uses its assigned provider profile."));

          const rows = yield* sql<{
            version: string;
          }>`SELECT CAST(version AS TEXT) AS version FROM worker_configs WHERE worker_id = ${workerId} ${rowLock(sql)}`;

          const version = (rows[0] ? BigInt(rows[0].version) : 0n) + 1n;

          const document = Option.getOrThrow(
            storedWorkerConfig(toJson(WorkerConfigSchema, create(WorkerConfigSchema, { ...config, version }))),
          );

          for (const profile of document.profiles ?? []) {
            if (profile.providers?.includes("PROVIDER_ACP"))
              return yield* Effect.fail(new Invalid("Define ACP executables in the owner's provider instances."));

            if (profile.apiKey)
              return yield* Effect.fail(new Invalid(`profile ${profile.id}: pass API keys as secret references`));

            // Secret variables only through the provider instances (InstanceStore), which store them encrypted.
            if (profile.env?.some((v) => v.value && (v.secret || isCredentialEnv(v.name ?? ""))))
              return yield* Effect.fail(
                new Invalid(`profile ${profile.id}: secret variables go through the profile settings`),
              );
          }

          const stored: StoredWorkerConfig = document.profiles
            ? Object.assign({}, document, {
                profiles: document.profiles.map((profile) => {
                  const ref = profile.id ? secretRefs[profile.id] : undefined;

                  return ref ? Object.assign({}, profile, { apiKey: { secretRef: ref } }) : profile;
                }),
              })
            : document;

          yield* sql`
                  INSERT INTO worker_configs (worker_id, version, config, updated_by) VALUES (${workerId}, ${version}, ${JSON.stringify(stored)}, ${updatedBy})
                  ON CONFLICT (worker_id) DO UPDATE SET version = EXCLUDED.version, config = EXCLUDED.config, updated_by = EXCLUDED.updated_by, updated_at = ${databaseNow(sql)}`;
          yield* sql`DELETE FROM worker_config_secrets WHERE worker_id = ${workerId}`;

          const refs = [...new Set(Object.values(secretRefs))];

          if (refs.length)
            yield* sql`INSERT INTO worker_config_secrets(worker_id,secret_id)
            SELECT ${workerId},refs.* FROM (${uuidSet(sql, refs)}) refs WHERE true ON CONFLICT DO NOTHING`;

          return version;
        }),
      ),

    putSecret: ({ ownerUserId, name, plaintext, createdBy }) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ id: string }>`
                INSERT INTO secrets (id, owner_user_id, name, ciphertext, key_id, created_by)
                VALUES (${Bun.randomUUIDv7()}, ${ownerUserId}, ${name}, ${encryptSecret(secretsKey, plaintext)}, ${SECRETS_KEY_ID}, ${createdBy})
                ON CONFLICT (${isSqlite(sql) ? sql`coalesce(owner_user_id,'')` : sql`owner_user_id`}, name) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, key_id = EXCLUDED.key_id, rotated_at = ${databaseNow(sql)}
                RETURNING id`;

        return (yield* one(rows, "secret")).id;
      }),

    workerConfig: (workerId) =>
      Effect.gen(function* () {
        const rows = yield* sql<{
          config: JsonValue | null;
          version: string;
          check_minutes: number;
          owner_user_id: string | null;
          pool_key: string | null;
          acp_assignments: Record<string, boolean>;
        }>`
                SELECT c.config, w.owner_user_id, ${poolProfileKey(sql)} AS pool_key, CAST(c.version AS TEXT) AS version, ${acpAssignments(sql)} AS acp_assignments, COALESCE(CAST(c.config->>'cliUpdateCheckMinutes' AS INTEGER),
                  CAST(s.settings->'cliUpdates'->>'intervalMinutes' AS INTEGER), 360) AS check_minutes
                FROM worker_configs c JOIN workers w ON w.id = c.worker_id
                LEFT JOIN user_settings s ON s.user_id = w.owner_user_id WHERE c.worker_id = ${workerId}`.pipe(
          Effect.map(jsonRows(sql, "config", "acp_assignments")),
        );

        const [row] = rows;

        if (!row?.config) return undefined;
        // Rebuild the lease grant even on reconnect. A stale or edited cache must never widen it.
        const pool = row.pool_key !== null ? yield* poolWorkerConfig(sql, row.owner_user_id, row.pool_key) : undefined;

        const config = scopedWorkerConfig(
          Option.getOrThrow(storedWorkerConfig(pool ?? row.config)),
          row.acp_assignments,
        );

        // Resolve {"secretRef": id} placeholders right before sending; plaintext never touches the table.
        const refs = [
          ...new Set(
            (config.profiles ?? [])
              .flatMap((profile) => [profile.apiKey, ...(profile.env ?? []).map((v) => v.value)])
              .flatMap((value) => (value === undefined ? [] : (reference(value) ?? []))),
          ),
        ];

        const secrets = refs.length
          ? yield* sql<{
              id: string;
              ciphertext: Uint8Array;
            }>`SELECT id,ciphertext FROM secrets WHERE id IN (${uuidSet(sql, refs)})
            ${
              pool
                ? sql`AND owner_user_id=${row.owner_user_id} AND EXISTS (
              SELECT 1 FROM workers w WHERE w.id=${workerId} AND w.owner_user_id=${row.owner_user_id}
                AND ${poolProfileKey(sql)} = ${row.pool_key})`
                : sql``
            }`
          : [];

        if (pool && secrets.length !== refs.length)
          return create(WorkerConfigSchema, { version: BigInt(row.version), cliUpdateCheckMinutes: 0 });
        const byId = new Map(secrets.map((row) => [row.id, row.ciphertext]));

        const profiles = resolveProfiles(config.profiles ?? [], byId, secretsKey);

        const resolved = fromJsonString(
          WorkerConfigSchema,
          JSON.stringify(config.profiles ? Object.assign({}, config, { profiles }) : config),
        );

        resolved.cliUpdateCheckMinutes = pool?.cliUpdateCheckMinutes ?? row.check_minutes;
        resolved.version = BigInt(row.version);

        return resolved;
      }),

    configApplied: (workerId, report) =>
      sql`
              UPDATE worker_configs SET applied_version = ${report.version}, applied_ok = ${report.applied}, applied_at = ${databaseNow(sql)},
                                        apply_report = ${JSON.stringify(toJson(ConfigAppliedSchema, report))}
               WHERE worker_id = ${workerId} AND version >= ${report.version}`.pipe(Effect.asVoid),
  };
}

function resolveProfiles(stored: readonly StoredProfile[], byId: ReadonlyMap<string, Uint8Array>, secretsKey: Buffer) {
  const resolve = (value: Schema.Json) => {
    const ref = reference(value);

    if (!ref) return value;
    const ciphertext = byId.get(ref);

    return ciphertext ? decryptSecret(secretsKey, ciphertext) : "";
  };

  const profiles: StoredProfile[] = [];

  for (const profile of stored) {
    const env: NonNullable<StoredProfile["env"]>[number][] = [];

    for (const variable of profile.env ?? [])
      env.push(
        variable.value === undefined ? variable : Object.assign({}, variable, { value: resolve(variable.value) }),
      );

    profiles.push(
      Object.assign({}, profile, profile.apiKey ? { apiKey: resolve(profile.apiKey) } : {}, profile.env ? { env } : {}),
    );
  }

  return profiles;
}
