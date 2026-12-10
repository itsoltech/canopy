import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { ownerUsageStats, usageWindow } from "../usage/query.ts";
import { ownerActivity } from "../usage/owner-activity-report.ts";
import type { UiHandlers } from "./ui-service.ts";
import { actorUserId } from "./actor.ts";

export function usageHandlers(core: GatewayCore): Pick<UiHandlers, "getUsageStats" | "getOwnerActivity"> {
  return {
    getUsageStats: (request, context) => {
      usageWindow(request);

      return core[coreState].actions.run(ownerUsageStats(actorUserId(core, context), request));
    },
    getOwnerActivity: (_request, context) => core[coreState].actions.run(ownerActivity(actorUserId(core, context))),
  };
}
