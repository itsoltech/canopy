import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { getUsageStats, usageWindow } from "../usage/query.ts";
import { getOwnerActivity } from "../usage/owner-activity-report.ts";
import type { UiHandlers } from "./ui-service.ts";
import { actorUserId } from "./actor.ts";

export function usageHandlers(core: GatewayCore): Pick<UiHandlers, "getUsageStats" | "getOwnerActivity"> {
  return {
    getUsageStats: (request, context) => {
      usageWindow(request);
      const userId = actorUserId(core, context);

      return core[coreState].actions.run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          return yield* getUsageStats(sql, userId, request);
        }),
      );
    },
    getOwnerActivity: (_request, context) => {
      const { actions } = core[coreState];
      const userId = actorUserId(core, context);

      return actions.run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          return yield* getOwnerActivity(sql, userId);
        }),
      );
    },
  };
}
