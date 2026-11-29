import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { isEntityId, splitId } from "@canopy/domain/computers";
import type { JsonObject } from "@canopy/domain";
import { Invalid } from "../store/errors.ts";
import { isJsonObject } from "./json.ts";
import { BOT_PROJECT_UNAVAILABLE, projectInBotScope, readBotProjectIds } from "./project-scope.ts";
import { usesThreadConnection } from "./thread-tools.ts";
import type { StoredCall } from "./types.ts";

export const usesBotProjectScope = (call: StoredCall) =>
  call.tool.source === "platform" && usesThreadConnection(call.tool.name);

export interface BotProjectTargets {
  projects: string[];
  threads: string[];
  workspaces: string[];
  request: string;
  schedule: string;
}

/** Extract every placement, including the old and replacement targets of a schedule. */
export function botProjectTargets(call: StoredCall): BotProjectTargets {
  const a = call.arguments;
  const schedule = isJsonObject(a["new_thread"]) ? a["new_thread"] : undefined;
  const defaults = isJsonObject(a["thread_defaults"]) ? a["thread_defaults"] : undefined;

  const ids = (...values: Array<JsonObject[string] | undefined>) => [
    ...new Set(values.filter(Predicate.isString).filter(Boolean)),
  ];

  return {
    projects: ids(a["project_id"], schedule?.["project_id"]),
    threads: ids(a["thread_id"], a["parent_thread_id"], schedule?.["parent_thread_id"]),
    workspaces: ids(a["workspace_id"], schedule?.["workspace_id"], defaults?.["workspaceId"]),
    request: ids(a["request_id"])[0] ?? "",
    schedule: ids(a["schedule_id"])[0] ?? "",
  };
}

function localTargetProjects(sql: SqlClient.SqlClient, owner: string, targets: BotProjectTargets) {
  const { threads, workspaces, request, schedule } = targets;

  return sql<{ project_id: string }>`
    SELECT project_id::text FROM threads
      WHERE owner_user_id=${owner}::uuid AND deleted_at IS NULL AND moved_to IS NULL AND id=ANY(${threads}::uuid[])
    UNION ALL
    SELECT w.project_id::text FROM project_workspaces w JOIN projects p ON p.id=w.project_id
      WHERE p.owner_user_id=${owner}::uuid AND w.id=ANY(${workspaces}::uuid[])
    UNION ALL
    SELECT t.project_id::text FROM interaction_requests q JOIN threads t ON t.id=q.thread_id
      WHERE t.owner_user_id=${owner}::uuid AND t.deleted_at IS NULL AND t.moved_to IS NULL AND q.id=${request || null}::uuid
    UNION ALL
    SELECT s.project_id::text FROM schedules s JOIN projects p ON p.id=s.project_id
      WHERE p.owner_user_id=${owner}::uuid AND s.id=${schedule || null}::uuid`;
}

/** Invocation and the local mutation transaction use the same owner-scoped ID resolution. */
export function checkLocalBotProjectTargets(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  call: StoredCall,
  scope: readonly string[],
  targets: BotProjectTargets,
) {
  return Effect.gen(function* () {
    const deny = () => Effect.fail(new Invalid(BOT_PROJECT_UNAVAILABLE));
    const refIds = [...targets.projects, ...targets.threads, ...targets.workspaces, targets.request, targets.schedule];

    if (refIds.some((id) => id && !isEntityId(id))) return yield* deny();

    const ownSchedule =
      targets.schedule &&
      call.tool.name === "cancel_schedule" &&
      call.arguments["scope"] !== "platform" &&
      (call.arguments["scope"] === "wakeup" ||
        (!splitId(targets.schedule).node &&
          (yield* sql`SELECT 1 FROM bot_wakeups WHERE bot_id=${botId}::uuid AND id=${targets.schedule}::uuid`).length >
            0));

    const local = (ids: string[]) =>
      ids.flatMap((id) => {
        const normalized = id.toLowerCase();

        return splitId(normalized).node ? [] : [normalized];
      });

    const localTargets = {
      projects: targets.projects,
      threads: local(targets.threads),
      workspaces: local(targets.workspaces),
      request: local([targets.request])[0] ?? "",
      schedule: ownSchedule ? "" : targets.schedule.toLowerCase(),
    };

    const expected =
      localTargets.threads.length + localTargets.workspaces.length + +!!localTargets.request + +!!localTargets.schedule;

    if (call.tool.name === "create_project" || targets.projects.some((id) => !projectInBotScope(scope, id)))
      return yield* deny();

    if (splitId(localTargets.schedule).node) return yield* deny();

    if (!expected) return;

    const found = yield* localTargetProjects(sql, owner, localTargets);

    if (found.length !== expected || found.some((row) => !projectInBotScope(scope, row.project_id)))
      return yield* deny();
  });
}

/** Call while holding the bot's fenced lease, which serializes updates of its configuration. */
export function checkBotProjectMutation(
  sql: SqlClient.SqlClient,
  turn: { bot_id: string },
  call: StoredCall,
  remoteScope?: readonly string[],
) {
  return Effect.gen(function* () {
    if (!usesBotProjectScope(call)) return;
    const [bot] = yield* sql<{ owner_user_id: string }>`SELECT owner_user_id FROM bots WHERE id=${turn.bot_id}::uuid`;

    if (!bot) return yield* Effect.fail(new Invalid("Bot is unavailable."));
    const scope = yield* readBotProjectIds(sql, bot.owner_user_id, turn.bot_id);

    if (!scope) return;
    const targets = botProjectTargets(call);

    const remote = [
      ...targets.projects,
      ...targets.threads,
      ...targets.workspaces,
      targets.request,
      targets.schedule,
    ].some((id) => Boolean(splitId(id).node));

    if (
      remote &&
      (!remoteScope || scope.length !== remoteScope.length || scope.some((id) => !remoteScope.includes(id)))
    )
      return yield* Effect.fail(new Invalid(BOT_PROJECT_UNAVAILABLE));

    yield* checkLocalBotProjectTargets(sql, bot.owner_user_id, turn.bot_id, call, scope, targets);
  });
}
