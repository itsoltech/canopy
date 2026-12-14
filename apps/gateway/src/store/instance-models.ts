import { arrayParam } from "../sql-values.ts";
import { rowLock, databaseNow } from "./storage-sql.ts";
import { instanceRows } from "./instance-rows.ts";
import { create } from "@bufbuild/protobuf";
import { ProviderProfileKind, ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import {
  acceptsInstance,
  enabledOn,
  instanceKey,
  modelsRule,
  providerOf,
  type InstanceRow,
  type StoredOverrides,
} from "./instance-config.ts";
import { Invalid, NotFound } from "./store.ts";
import { MAX_MODELS, checkBaseUrl, harnessOrFail, report, toUi, type InstanceApi } from "./instance-checks.ts";
import type { InstanceCore } from "./instance-queries.ts";
import { workerAgentId } from "./instance-branding.ts";
import type { ConfigJournal } from "./hooks.ts";

/** Model choices, the per-worker view and endpoints registered by the CLI. */
export function instanceModels(
  sql: SqlClient.SqlClient,
  config: ConfigJournal,
  core: InstanceCore,
): Pick<InstanceApi, "setModels" | "sync" | "workerInstances" | "modelRules" | "registerEndpoint"> {
  const { instances, assignments, workers, sync } = core;

  return {
    setModels: (userId, request) =>
      config.transaction(
        sql,
        Effect.gen(function* () {
          const harness = yield* harnessOrFail(request.harness);
          const models = request.models;

          const lists = [models?.favorites ?? [], models?.hidden ?? [], models?.shown ?? [], models?.custom ?? []].map(
            (l) => [...new Set(l.map((m) => m.trim()).filter(Boolean))],
          );

          const [favorites = [], hidden = [], shown = [], custom = []] = lists;

          if (lists.some((l) => l.length > MAX_MODELS) || lists.flat().some((m) => m.length > 200 || /\s/.test(m)))
            return yield* Effect.fail(new Invalid("invalid model list"));

          if (custom.length > 100) return yield* Effect.fail(new Invalid("at most 100 custom models"));

          if (request.favoritesOnly) {
            const updated =
              yield* sql`UPDATE provider_instances SET favorites = ${arrayParam(sql, favorites, "text")}, updated_at = ${databaseNow(sql)} WHERE harness = ${harness} AND id = ${request.id} AND (created_by IS NULL OR created_by=${userId}) RETURNING id`;

            if (updated.length === 0)
              return yield* Effect.fail(new NotFound(`provider instance ${harness}/${request.id} not found`));

            return;
          }

          const rows = yield* sql`
                UPDATE provider_instances
                   SET favorites = ${arrayParam(sql, favorites, "text")}, hidden_models = ${arrayParam(sql, hidden, "text")}, shown_models = ${arrayParam(sql, shown, "text")}, custom_models = ${arrayParam(sql, custom, "text")}, updated_at = ${databaseNow(sql)}
                 WHERE harness = ${harness} AND id = ${request.id} AND (created_by IS NULL OR created_by=${userId}) RETURNING id`;

          if (rows.length === 0)
            return yield* Effect.fail(new NotFound(`provider instance ${harness}/${request.id} not found`));
        }).pipe(Effect.tap(() => config.recordProviders(sql))),
      ),
    sync: (userId, workerIds) => config.transaction(sql, sync(userId, workerIds)),
    workerInstances: (userId) =>
      Effect.gen(function* () {
        const [all, rows, workerRows] = [yield* instances(userId), yield* assignments(userId), yield* workers(userId)];

        return new Map(
          workerRows.map((w) => {
            const applied = report(w);
            const pool = w.pool_key !== null;
            const workerAssignments = pool ? [] : rows;

            return [
              w.id,
              all
                .filter((row) =>
                  pool
                    ? w.pool_key === instanceKey(row.harness, row.id) &&
                      row.kind === "endpoint" &&
                      row.created_by === w.owner_user_id &&
                      !!row.proxy_id &&
                      row.proxy_owner === w.owner_user_id
                    : acceptsInstance(row, w.owner_user_id),
                )
                .map((row) => {
                  const provider = providerOf(row.harness);
                  const reported = applied?.profiles.find((p) => p.id === row.id && p.providers.includes(provider));

                  const assignment = workerAssignments.find(
                    (a) => a.harness === row.harness && a.instance_id === row.id && a.worker_id === w.id,
                  );

                  return create(ui.WorkerInstanceSchema, {
                    harness: provider,
                    id: row.id,
                    label: row.label,
                    agentId: workerAgentId(row, assignment, w),
                    accentColor: row.accent_color,
                    ownLogin: !pool && row.runtime?.ownLogin === true,
                    enabled: pool || enabledOn(row, assignment),
                    available: reported?.available ?? false,
                    detail: reported ? reported.detail : "not reported by the worker yet",
                    favorites: row.favorites,
                    kind:
                      assignment?.proxy_id || row.kind === "endpoint"
                        ? ProviderProfileKind.CLIPROXYAPI
                        : ProviderProfileKind.NATIVE,
                    status: toUi(row, workerAssignments, [w], []).workers[0],
                  });
                }),
            ] as const;
          }),
        );
      }),
    modelRules: (userId) => instances(userId).pipe(Effect.map((rows) => rows.map(modelsRule))),
    registerEndpoint: ({ userId, workerId, baseUrl, apiKey }) =>
      config.transaction(
        sql,
        Effect.gen(function* () {
          const problem = checkBaseUrl(baseUrl);

          if (problem) return yield* Effect.fail(new Invalid(problem));

          for (const harness of ["claude", "codex", "grok"] as const) {
            const found =
              (yield* sql<InstanceRow>`SELECT * FROM provider_instances WHERE harness = ${harness} AND id = 'cliproxyapi' ${rowLock(sql)}`.pipe(
                Effect.map(instanceRows(sql)),
              ))[0];

            let overrides: StoredOverrides = {};

            if (!found) {
              yield* sql`
                      INSERT INTO provider_instances (harness, id, label, kind, base_url, api_key, created_by)
                      VALUES (${harness}, 'cliproxyapi', 'CLIProxyAPI', 'endpoint', ${baseUrl}, ${JSON.stringify(apiKey)}, ${userId})`;
            } else if (found.kind !== "endpoint") {
              return yield* Effect.fail(new Invalid(`${harness}/cliproxyapi exists and is not an endpoint`));
            } else {
              if (found.base_url !== baseUrl) overrides.baseUrl = baseUrl;

              if (found.api_key?.secretRef !== apiKey.secretRef) overrides.apiKey = apiKey;
            }

            yield* sql`
                    INSERT INTO provider_instance_workers (harness, instance_id, worker_id, enabled, overrides)
                    VALUES (${harness}, 'cliproxyapi', ${workerId}, true, ${JSON.stringify(overrides)})
                    ON CONFLICT (harness, instance_id, worker_id) DO UPDATE SET enabled = true, overrides = EXCLUDED.overrides, updated_at = ${databaseNow(sql)}`;
            overrides = {};
          }

          yield* config.recordProviders(sql);
        }),
      ),
  };
}
