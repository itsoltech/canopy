import { isSqlite, uuidSet, databaseNow, rowLock } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { acpAssignments } from "./acp-instances.ts";
import { harnessName } from "@canopy/domain/harnesses";
import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ProfileModelsSchema, Provider, ui, type ModelInfo, type ProfileModels } from "@canopy/contracts";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { queryMethods } from "../diagnostics/query-context.ts";

/**
 * Model catalogs of the workers (docs/ui-api.md, docs/protocol.md#modele-effort-i-steer): the last report
 * of each worker, with explicit instance refreshes merged into the matching configuration.
 */

interface Row {
  worker_id: string;
  config_version: bigint | number;
  acp_assignments?: Record<string, boolean>;
  /** jsonb written by `save`: an array of ProfileModels in protobuf JSON form. */
  profiles: JsonValue[];
  updated_at: Date;
}

export class ModelStore extends Context.Service<
  ModelStore,
  {
    save(input: {
      workerId: string;
      configVersion: bigint;
      profiles: readonly ProfileModels[];
    }): Effect.Effect<ui.WorkerModels, SqlError.SqlError>;
    saveProfile(
      workerId: string,
      configVersion: bigint,
      profile: ProfileModels,
    ): Effect.Effect<boolean, SqlError.SqlError>;
    /** Accessible catalogs: omitted IDs select all owned/shared workers; explicit empty IDs select none. */
    catalogs(owner: string, workerIds?: readonly string[]): Effect.Effect<ui.WorkerModels[], SqlError.SqlError>;
  }
>()("canopy/gateway/ModelStore") {
  static readonly layer = Layer.effect(
    ModelStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const toUi = (row: Row) =>
        create(ui.WorkerModelsSchema, {
          workerId: row.worker_id,
          configVersion: BigInt(row.config_version),
          profiles: row.profiles
            .map((p) => fromJson(ProfileModelsSchema, p, { ignoreUnknownFields: true }))
            .filter(
              (p) => p.provider !== Provider.ACP || !row.acp_assignments || row.acp_assignments[p.profileId] === true,
            ),
          updatedAt: timestampFromDate(new Date(row.updated_at)),
        });

      const save = (workerId: string, configVersion: bigint, profiles: readonly ProfileModels[]) =>
        sql<Row>`
            INSERT INTO worker_model_catalogs (worker_id, config_version, profiles)
            VALUES (${workerId}, ${configVersion}, ${JSON.stringify(profiles.map((p) => toJson(ProfileModelsSchema, p)))})
            ON CONFLICT (worker_id) DO UPDATE SET config_version = EXCLUDED.config_version, profiles = EXCLUDED.profiles, updated_at = ${databaseNow(sql)}
            RETURNING *, CAST(config_version AS TEXT) AS config_version`.pipe(
          Effect.map(jsonRows(sql, "profiles")),
          Effect.map((rows) => toUi(rows[0]!)),
        );

      const store = ModelStore.of({
        save: ({ workerId, configVersion, profiles }) => save(workerId, configVersion, profiles),
        saveProfile: (workerId, configVersion, profile) =>
          sql.withTransaction(
            Effect.gen(function* () {
              // The first refresh can arrive before the first full report. Concurrent refreshes share this row.
              yield* sql`INSERT INTO worker_model_catalogs(worker_id, config_version, profiles)
              VALUES (${workerId}, ${configVersion}, '[]') ON CONFLICT(worker_id) DO NOTHING`;

              const rows = yield* sql<Row>`SELECT *, CAST(config_version AS TEXT) AS config_version
              FROM worker_model_catalogs WHERE worker_id=${workerId} ${rowLock(sql)}`.pipe(
                Effect.map(jsonRows(sql, "profiles")),
              );

              const catalog = toUi(rows[0]!);

              if (catalog.configVersion !== configVersion) return false;

              const index = catalog.profiles.findIndex(
                (p) => p.provider === profile.provider && (p.profileId || "native") === (profile.profileId || "native"),
              );

              if (index < 0) catalog.profiles.push(profile);
              else catalog.profiles[index] = profile;
              yield* save(workerId, configVersion, catalog.profiles);

              return true;
            }),
          ),

        catalogs: (owner, workerIds) => {
          if (workerIds?.length === 0) return Effect.succeed([]);

          return sql<Row>`
            SELECT m.*, CAST(m.config_version AS TEXT) AS config_version, CASE WHEN w.owner_user_id=${owner} AND ${isSqlite(sql) ? sql`json_type(w.capabilities,'$.acpAgents')='true'` : sql`w.capabilities->>'acpAgents'='true'`}
              THEN ${acpAssignments(sql)} ELSE '{}' END AS acp_assignments FROM worker_model_catalogs m JOIN workers w ON w.id = m.worker_id
            WHERE (w.owner_user_id = ${owner} OR w.owner_user_id IS NULL)
              AND w.archived_at IS NULL
              ${workerIds ? sql`AND m.worker_id IN (${uuidSet(sql, workerIds)})` : sql``}
            ORDER BY m.worker_id`.pipe(
            Effect.map(jsonRows(sql, "profiles", "acp_assignments")),
            Effect.map((rows) => rows.map(toUi)),
          );
        },
      });

      return queryMethods("models.store", store);
    }),
  );
}

/** The catalog entry a model id names (also by the model an alias resolves to); the default model for "". */
export function findModel(catalog: ProfileModels, model: string): ModelInfo | undefined {
  return model
    ? catalog.models.find((m) => m.id === model || m.resolvedModel === model || m.aliases.includes(model))
    : catalog.models.find((m) => m.isDefault);
}

/**
 * The effort a turn is started with (docs/protocol.md#modele-effort-i-steer). A model the catalog knows decides:
 * without efforts it gets none, an effort it does not offer falls back to its default effort (or none). An
 * unknown model (no catalog, a free-text id) keeps the effort as chosen; the worker has the final word.
 */
export function turnEffort(catalog: ProfileModels | undefined, model: string, effort: string): string {
  if (!effort || !catalog) return effort;
  const info = findModel(catalog, model);

  if (!info || info.efforts.includes(effort)) return effort;

  return info.efforts.includes(info.defaultEffort) ? info.defaultEffort : "";
}

/**
 * Checks a model and effort against a profile's catalog. Lenient where the catalog cannot tell: no catalog,
 * an incomplete one (detail), or a model without effort data passes.
 * Returns a problem for the user, or undefined.
 */
export function modelProblem(
  catalog: ProfileModels | undefined,
  provider: Provider,
  profileId: string,
  model: string,
  effort: string,
): string | undefined {
  if (model.length > 200 || effort.length > 40) return "model or effort is too long";

  if (effort && !/^[a-z][a-z0-9_-]*$/.test(effort)) return `invalid reasoning effort "${effort}"`;

  if (!catalog || catalog.detail || catalog.models.length === 0) return undefined;
  const name = harnessName(provider);
  const info = findModel(catalog, model);

  if (model && !info) return `${name} on profile "${profileId || "native"}" does not offer the model "${model}"`;

  if (effort && info && info.efforts.length > 0 && !info.efforts.includes(effort)) {
    return `${info.displayName || info.id} supports the reasoning efforts ${info.efforts.join(", ")}, not "${effort}"`;
  }

  return undefined;
}

/** Accelerated execution is offered per model and account. Missing capability data never grants it. */
export function serviceTierProblem(
  catalog: ProfileModels | undefined,
  model: string,
  serviceTier: string,
): string | undefined {
  if (!serviceTier || serviceTier === "default") return undefined;

  if (serviceTier.length > 100 || !/^[a-z][a-z0-9_-]*$/.test(serviceTier)) return "invalid execution speed";
  const info = catalog && findModel(catalog, model);

  if (info?.serviceTiers.some((tier) => tier.id === serviceTier)) return undefined;

  return `Execution speed "${serviceTier}" is unavailable for this model and account. Refresh the model list or choose Standard.`;
}

/** Only implicit inheritance can drop an accelerated tier when the user chooses another model. */
export function inheritedServiceTier(
  catalog: ProfileModels | undefined,
  model: string,
  sourceModel: string,
  serviceTier: string,
): string {
  return model !== sourceModel && serviceTierProblem(catalog, model, serviceTier) ? "default" : serviceTier;
}
