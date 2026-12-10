import { jsonRows, botRows, isSqlite, databaseNow, uuidSet } from "./storage.ts";
import { parseCustomMascotShape } from "@canopy/domain/bot-mascot";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { bots, ProfileModelsSchema, Provider, type ProfileModels } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { Invalid } from "../store/store.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "../store/module-access.ts";
import { harnessOf, type InstanceRow } from "../store/instance-config.ts";
import { serviceTierProblem } from "../store/models.ts";
import { nextHop } from "./policy.ts";
import type { BotRow } from "./types.ts";
import { MAX_BOTS_PER_USER, botConfiguration, botView, uuid } from "./store-views.ts";
import type { BotAccess } from "./store-access.ts";
import { validBotProjectScope } from "./project-scope.ts";
import { splitId } from "@canopy/domain/computers";
import { removeRevokedThreadSubscriptions } from "./trigger-removal.ts";
import type { botQueue } from "./store-queue.ts";

/** Checks a bot configuration against its instance, catalog, connectors and mentions. */
function botValidate(
  sql: SqlClient.SqlClient,
  { server }: Pick<BotAccess, "server">,
  catalogs: (user: string, config: bots.BotConfiguration) => Effect.Effect<ProfileModels[], SqlError.SqlError>,
) {
  return (user: string, config: bots.BotConfiguration, requireCatalog = false) =>
    Effect.gen(function* () {
      if (
        !config.name.trim() ||
        config.name.length > 80 ||
        // oxlint-disable-next-line no-control-regex -- a bot name is one line of visible text
        /[\x00-\x1f\x7f]/.test(config.name) ||
        (![
          "round",
          "cloud",
          "diamond",
          "spark",
          "clover",
          "blob",
          "flower",
          "droplet",
          "pill",
          "triangle",
          "square",
          "star",
          "hexagon",
          "pumpkin",
        ].includes(config.shape) &&
          !parseCustomMascotShape(config.shape)) ||
        !/^#[0-9a-f]{6}$/i.test(config.color)
      )
        return yield* Effect.fail(new Invalid("a name, known mascot shape and #rrggbb color are required"));

      if (
        !supportsIsolatedRuns(config.provider) ||
        !config.model ||
        config.model.length > 200 ||
        config.effort.length > 40 ||
        config.instructions.length > 32_000
      )
        return yield* Effect.fail(new Invalid("invalid bot model configuration"));

      if (
        !["safe", "always", "full_auto", "full_access", ""].includes(config.approvalPolicy) ||
        !["", "same_bot", "user_default", "ask", "read_only", "accept_edits", "full_auto", "full_access"].includes(
          config.threadPermission ?? "",
        ) ||
        config.mcpServerIds.length > 32 ||
        new Set(config.mcpServerIds).size !== config.mcpServerIds.length
      )
        return yield* Effect.fail(new Invalid("invalid approval policy or MCP connections"));

      const instances = yield* sql<Pick<InstanceRow, "custom_models">>`SELECT custom_models FROM provider_instances
          WHERE harness = ${harnessOf(config.provider)} AND id = ${config.providerInstance}
            AND (created_by=${user} OR created_by IS NULL)`.pipe(jsonRows(sql, "custom_models"));

      if (!instances[0]) return yield* Effect.fail(new Invalid("choose an existing provider instance"));

      if (config.workerId) {
        const workers =
          yield* sql`SELECT w.id FROM workers w JOIN provider_instances i ON i.harness = ${harnessOf(config.provider)} AND i.id = ${config.providerInstance}
          LEFT JOIN provider_instance_workers a ON a.worker_id = w.id AND a.harness = i.harness AND a.instance_id = i.id
          WHERE w.id = ${config.workerId} AND (w.owner_user_id = ${user} OR w.owner_user_id IS NULL) AND w.revoked_at IS NULL AND w.archived_at IS NULL
          AND coalesce(a.enabled, i.all_workers)`;

        if (!workers.length)
          return yield* Effect.fail(new Invalid("choose a worker with this provider instance enabled"));
      }

      const mcpServerIds = new Set<string>();

      for (const id of config.mcpServerIds) {
        const account = yield* server(user, id);

        if (account.connector_type === "github_repository")
          return yield* Effect.fail(new Invalid("Open GitHub in Canopy to manage repository access."));
        mcpServerIds.add(account.id);
      }

      const catalog = yield* catalogs(user, config);

      if (
        (requireCatalog || catalog.some((p) => p.models.length > 0)) &&
        !instances[0].custom_models.includes(config.model) &&
        !catalog.some((p) =>
          p.models.some(
            (m) => m.id === config.model || m.resolvedModel === config.model || m.aliases.includes(config.model),
          ),
        )
      )
        return yield* Effect.fail(
          new Invalid(
            "this provider instance has no matching model in its worker catalog; use list_models or configure a custom model in Settings",
          ),
        );

      const efforts = catalog
        .flatMap((p) => p.models)
        .filter((m) => m.id === config.model || m.resolvedModel === config.model || m.aliases.includes(config.model))
        .flatMap((m) => m.efforts);

      if (config.effort && efforts.length && !efforts.includes(config.effort))
        return yield* Effect.fail(new Invalid("this model does not offer that effort"));

      if (config.serviceTier && config.serviceTier !== "default") {
        const problems = catalog.map((profile) => serviceTierProblem(profile, config.model, config.serviceTier));

        if (!problems.length || problems.every(Boolean))
          return yield* Effect.fail(
            new Invalid(problems[0] || "Execution speed is unavailable for this model and account."),
          );
      }

      return create(bots.BotConfigurationSchema, {
        ...config,
        mcpServerIds: [...mcpServerIds],
        workerId: config.workerId.toLowerCase(),
        name: config.name.trim().normalize("NFC"),
        color: config.color.toLowerCase(),
        approvalPolicy: config.approvalPolicy || "safe",
      });
    });
}

function checkedProjectScope(
  sql: SqlClient.SqlClient,
  user: string,
  requested: bots.BotProjectScope | undefined,
  previous: bots.BotProjectScope | undefined,
) {
  return Effect.gen(function* () {
    if (!requested) return previous;

    if (!validBotProjectScope(requested))
      return yield* Effect.fail(new Invalid("Choose all projects or select from your projects."));

    const known = new Set(previous?.projectIds.map((id) => id.toLowerCase()));

    const added = requested.projectIds
      .map((id) => id.toLowerCase())
      .filter((id) => !splitId(id).node && !known.has(id));

    if (added.length) {
      const found = yield* sql`SELECT id FROM projects WHERE owner_user_id=${user}
        AND archived_at IS NULL AND id IN (${uuidSet(sql, added)})`;

      if (found.length !== added.length)
        return yield* Effect.fail(new Invalid("Choose projects that are available to this bot."));
    }

    return requested;
  });
}

/** Bot configurations: validation, harness catalog and saving. */
export function botConfig(
  sql: SqlClient.SqlClient,
  access: BotAccess,
  enqueue: ReturnType<typeof botQueue>["enqueue"],
) {
  const { handoffs, owned, server } = access;

  /** What the workers last reported for the bot's instance (aliases and their concrete models). */
  const catalogs = (user: string, config: bots.BotConfiguration) =>
    sql<{
      profile: JsonValue;
    }>`SELECT p.value AS profile FROM worker_model_catalogs c JOIN workers w ON w.id=c.worker_id
      ${isSqlite(sql) ? sql`CROSS JOIN json_each(c.profiles) p` : sql`CROSS JOIN LATERAL jsonb_array_elements(c.profiles) WITH ORDINALITY p(value,position)`}
      WHERE (w.owner_user_id=${user} OR w.owner_user_id IS NULL)
        AND (CAST(${config.workerId || null} AS TEXT) IS NULL OR c.worker_id = ${config.workerId || null})
        AND CAST(p.value->>'provider' AS TEXT) IN (${"PROVIDER_" + Provider[config.provider]}, ${String(config.provider)})
        AND coalesce(p.value->>'profileId','')=${config.providerInstance}
      ORDER BY c.worker_id,${isSqlite(sql) ? sql`p.key` : sql`p.position`}`
      .pipe(jsonRows(sql, "profile"))
      .pipe(
        Effect.map((rows): ProfileModels[] =>
          rows.map((r) => fromJson(ProfileModelsSchema, r.profile, { ignoreUnknownFields: true })),
        ),
      );

  const validate = botValidate(sql, { server }, catalogs);

  const save = (
    user: string,
    config: bots.BotConfiguration,
    options: { id?: string; requestId?: string; projectScope?: bots.BotProjectScope | undefined },
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const enabled = yield* lockedOwnerModule(sql, user, "bots");

        if (!options.id && !enabled) return yield* Effect.fail(new Invalid(moduleDisabledMessage("bots")));
        const prior = options.id ? yield* owned(user, options.id, true) : undefined;

        if (prior?.moved_to) return yield* Effect.fail(new Invalid("This bot is moving to another computer."));
        const before = prior && botConfiguration(prior);

        // Serialize names per owner, including concurrent create/update/self-edit requests.
        if (!isSqlite(sql)) yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${user}, 0))`;

        // Idempotent creates must keep succeeding even when the owner has since reached the cap.
        if (!options.id && options.requestId) {
          const previous =
            (yield* sql<BotRow>`SELECT *, CAST(revision AS TEXT) AS revision, CAST(last_read_seq AS TEXT) AS last_read_seq FROM bots WHERE owner_user_id = ${user} AND client_request_id = ${options.requestId}`.pipe(
              botRows(sql),
            ))[0];

          if (previous)
            return previous.deleted_at
              ? yield* Effect.fail(new Invalid("create request refers to a deleted bot"))
              : botView(previous);
        }

        const projectScope = yield* checkedProjectScope(sql, user, options.projectScope, before?.projectScope);

        const checked = yield* validate(
          user,
          create(bots.BotConfigurationSchema, {
            ...config,
            threadPermission: config.threadPermission ?? before?.threadPermission ?? "user_default",
            webAccess: config.webAccess ?? before?.webAccess ?? true,
            files: config.files ?? before?.files ?? true,
            trustedRunPermissions: config.trustedRunPermissions ?? before?.trustedRunPermissions ?? false,
            projectScope,
          }),
          !options.id,
        );

        const existing = yield* sql<{
          name: string;
        }>`SELECT configuration ->> 'name' AS name FROM bots WHERE owner_user_id = ${user} AND deleted_at IS NULL
      AND id <> ${options.id ?? "00000000-0000-0000-0000-000000000000"}
      AND (CAST(${options.requestId ?? null} AS TEXT) IS NULL OR client_request_id <> ${options.requestId ?? null})`;

        // Use the wizard's exact Unicode/case comparison, independent of the database locale.
        if (existing.some((row) => row.name.trim().normalize("NFC").toLowerCase() === checked.name.toLowerCase()))
          return yield* Effect.fail(new Invalid("another bot already has that name"));
        const id = options.id ?? uuid();
        let row: BotRow;

        if (prior) {
          if (options.projectScope)
            yield* removeRevokedThreadSubscriptions(sql, enqueue, prior, options.projectScope, enabled);

          const rows =
            yield* sql<BotRow>`UPDATE bots SET configuration = ${JSON.stringify(toJson(bots.BotConfigurationSchema, checked))},
        provider = ${harnessOf(checked.provider)}, provider_instance = ${checked.providerInstance}, updated_at = ${databaseNow(sql)}, revision = revision + 1 WHERE id = ${id} RETURNING *, CAST(revision AS TEXT) AS revision, CAST(last_read_seq AS TEXT) AS last_read_seq`.pipe(
              botRows(sql),
            );

          row = rows[0]!;
        } else {
          if (!options.requestId || options.requestId.length > 200)
            return yield* Effect.fail(new Invalid("client_request_id is required"));

          const count = (yield* sql<{
            count: number;
          }>`SELECT CAST(count(*) AS INTEGER) AS count FROM bots WHERE owner_user_id = ${user} AND deleted_at IS NULL`)[0]!
            .count;

          if (count >= MAX_BOTS_PER_USER)
            return yield* Effect.fail(
              new Invalid(
                `bot limit reached (${MAX_BOTS_PER_USER} per user, including archived bots); delete a bot before creating another`,
              ),
            );
          yield* sql`INSERT INTO bots(id, owner_user_id, client_request_id, configuration, provider, provider_instance)
        VALUES (${id}, ${user}, ${options.requestId}, ${JSON.stringify(toJson(bots.BotConfigurationSchema, checked))},
          ${harnessOf(checked.provider)}, ${checked.providerInstance}) ON CONFLICT(owner_user_id, client_request_id) DO NOTHING`;
          row =
            (yield* sql<BotRow>`SELECT *, CAST(revision AS TEXT) AS revision, CAST(last_read_seq AS TEXT) AS last_read_seq FROM bots WHERE owner_user_id = ${user} AND client_request_id = ${options.requestId} AND deleted_at IS NULL`.pipe(
              botRows(sql),
            ))[0]!;

          if (!row) return yield* Effect.fail(new Invalid("create request refers to a deleted bot"));
        }

        // A repeated create returns the original definition rather than modifying its connections.
        const active = botConfiguration(row);

        if (before) yield* handoffs.enqueue(row.id, before, active, enabled);

        // Unrelated bot settings saves never reset grants configured on connector accounts.
        if (
          (!before && row.id === id) ||
          (before && JSON.stringify(before.mcpServerIds) !== JSON.stringify(active.mcpServerIds))
        ) {
          yield* sql`DELETE FROM connector_bot_grants WHERE bot_id=${row.id} AND account_id IN (SELECT id FROM connector_accounts WHERE connector_type='custom' AND NOT all_bots)`;

          for (const serverId of active.mcpServerIds)
            yield* sql`INSERT INTO connector_bot_grants(bot_id,account_id) VALUES (${row.id},${serverId}) ON CONFLICT DO NOTHING`;
        }

        return botView(row);
      }),
    );

  const creationHop = (hops: number) =>
    Effect.try({
      try: () => nextHop(hops),
      catch: (error) => (error instanceof Invalid ? error : new Invalid("Invalid message counter.")),
    });

  return { catalogs, validate, save, creationHop };
}
