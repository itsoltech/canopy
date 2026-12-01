import { jsonRows, rowLock } from "./storage.ts";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import type { JsonValue } from "@canopy/domain";
import { isEntityId } from "@canopy/domain/computers";
import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { isJsonObject } from "./json.ts";

export const BOT_PROJECT_UNAVAILABLE = "This project is outside the bot’s access. Choose a project in Bot settings.";

export function validBotProjectScope(scope: bots.BotProjectScope) {
  const ids = scope.projectIds;

  return (
    scope.allProjects !== undefined &&
    (!scope.allProjects || !ids.length) &&
    ids.every(isEntityId) &&
    new Set(ids.map((id) => id.toLowerCase())).size === ids.length
  );
}

export function projectInBotScope(scope: readonly string[] | undefined, projectId: string) {
  return !scope || scope.includes(projectId.toLowerCase());
}

/** An absent key predates project scope. A present but malformed restriction grants nothing. */
export function storedBotProjectScope(configuration: JsonValue): bots.BotProjectScope | undefined {
  const denied = () => create(bots.BotProjectScopeSchema, { allProjects: false });

  if (!isJsonObject(configuration)) return denied();

  if (Object.hasOwn(configuration, "project_scope")) return denied();

  if (!Object.hasOwn(configuration, "projectScope")) return undefined;
  const raw = configuration["projectScope"];

  if (!isJsonObject(raw)) return denied();
  const allProjects = raw["allProjects"];
  const projectIds = Object.hasOwn(raw, "projectIds") ? raw["projectIds"] : [];

  if (
    Object.keys(raw).some((key) => key !== "allProjects" && key !== "projectIds") ||
    !Predicate.isBoolean(allProjects) ||
    !Array.isArray(projectIds) ||
    !projectIds.every(Predicate.isString)
  )
    return denied();
  const scope = create(bots.BotProjectScopeSchema, { allProjects, projectIds });

  return validBotProjectScope(scope) ? scope : denied();
}

export function storedBotProjectIds(configuration: JsonValue): readonly string[] | undefined {
  const scope = storedBotProjectScope(configuration);

  return scope && !scope.allProjects ? scope.projectIds.map((id) => id.toLowerCase()) : undefined;
}

export function readBotProjectIds(sql: SqlClient.SqlClient, owner: string, botId: string, lock = false) {
  return sql<{ configuration: JsonValue }>`SELECT configuration FROM bots WHERE id=${botId} AND owner_user_id=${owner}
      AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL ${lock ? rowLock(sql) : sql``}`
    .pipe(jsonRows(sql, "configuration"))
    .pipe(
      Effect.flatMap((rows) => {
        const row = rows[0];

        if (!row) return Effect.fail(new Invalid("Bot is unavailable."));

        return Effect.succeed(storedBotProjectIds(row.configuration));
      }),
    );
}
