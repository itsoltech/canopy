import { runDatabase } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { isEntityId, splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { botActivityCandidates, botActivityDetails } from "../bots/plugin-activity.ts";
import { coreState } from "../core/core-context.ts";
import { actorUserId } from "./actor.ts";
import type { GatewayCore } from "../core/core.ts";
import {
  threadActivityDetails,
  threadActivityCandidates,
  type ActivityScope,
} from "../store/plugin-thread-activity.ts";
import { guard } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

const ACTOR_LIMIT = 16;
const FIELDS = new Set(["tools", "usage", "messages", "messageText"]);

function scopeOf({ scope, threadId, botId, projectId }: ui.GetPluginActivityRequest): ActivityScope {
  const valid = (id: string) => isEntityId(id) && !splitId(id.toLowerCase()).node;

  if (scope === "current" && !projectId) {
    if (!botId && valid(threadId)) return { kind: "current", threadId: threadId.toLowerCase() };

    if (!threadId && valid(botId)) return { kind: "current", botId: botId.toLowerCase() };
  }

  if (scope === "project" && !threadId && !botId && valid(projectId))
    return { kind: "project", projectId: projectId.toLowerCase() };

  if (scope === "gateway" && !threadId && !botId && !projectId) return { kind: "gateway" };

  throw new ConnectError("Invalid local plugin activity scope or ID", Code.InvalidArgument);
}

function active(state: string) {
  return state === "working" || state === "approval" || state === "answer" ? 1 : 0;
}

function snapshot(owner: string, scope: ActivityScope, fields: ReadonlySet<string>) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const limit = ACTOR_LIMIT + 1;

    const threads =
      scope.kind === "current" && "botId" in scope ? [] : yield* threadActivityCandidates(sql, owner, scope, limit);

    const bots =
      scope.kind === "current" && "threadId" in scope ? [] : yield* botActivityCandidates(sql, owner, scope, limit);

    const candidates = [
      ...threads.map((thread) => ({ actor: thread.actor, activityAt: thread.activityAt, thread })),
      ...bots.map((bot) => ({ ...bot, thread: undefined })),
    ].sort(
      (a, b) =>
        active(b.actor.state) - active(a.actor.state) ||
        b.activityAt.localeCompare(a.activityAt) ||
        a.actor.id.localeCompare(b.actor.id),
    );

    const actors = yield* Effect.forEach(candidates.slice(0, ACTOR_LIMIT), (row) =>
      row.thread
        ? threadActivityDetails(sql, owner, row.thread, fields)
        : botActivityDetails(sql, owner, row.actor, fields),
    );

    return create(ui.GetPluginActivityResponseSchema, { actors, truncated: candidates.length > ACTOR_LIMIT });
  });
}

export function pluginActivityHandlers(core: GatewayCore): Pick<UiHandlers, "getPluginActivity"> {
  const { runtime } = core[coreState].options;

  return {
    getPluginActivity: (request, context) =>
      guard(async () => {
        const scope = scopeOf(request);
        const fields = new Set(request.fields);

        if (request.fields.length !== fields.size || [...fields].some((field) => !FIELDS.has(field)))
          throw new ConnectError("Invalid plugin activity fields", Code.InvalidArgument);

        return runDatabase(runtime, snapshot(actorUserId(core, context), scope, fields), { signal: context.signal });
      }),
  };
}
