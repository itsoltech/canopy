import { runDatabase } from "../database-runner.ts";
import { ui } from "@canopy/contracts";
import { isEntityId, splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { pluginActivitySnapshot } from "../bots/plugin-activity-snapshot.ts";
import { coreState } from "../core/core-context.ts";
import { actorUserId } from "./actor.ts";
import type { GatewayCore } from "../core/core.ts";
import type { ActivityScope } from "../store/plugin-thread-activity.ts";
import { guard } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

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

export function pluginActivityHandlers(core: GatewayCore): Pick<UiHandlers, "getPluginActivity"> {
  const { runtime } = core[coreState].options;

  return {
    getPluginActivity: (request, context) =>
      guard(async () => {
        const scope = scopeOf(request);
        const fields = new Set(request.fields);

        if (request.fields.length !== fields.size || [...fields].some((field) => !FIELDS.has(field)))
          throw new ConnectError("Invalid plugin activity fields", Code.InvalidArgument);

        return runDatabase(runtime, pluginActivitySnapshot(actorUserId(core, context), scope, fields), {
          signal: context.signal,
        });
      }),
  };
}
