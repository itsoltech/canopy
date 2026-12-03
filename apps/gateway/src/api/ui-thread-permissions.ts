import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { GatewayCore } from "../core/core.ts";
import { guard } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

export function threadPermissionHandlers(
  core: GatewayCore,
): Pick<UiHandlers, "updateTurnPermissions" | "setDelegatedThreadPermissions"> {
  return {
    setDelegatedThreadPermissions: ({ threadId, permissionMode }) =>
      guard(async () =>
        create(ui.UpdateThreadResponseSchema, {
          thread: await core.updateThread(
            create(ui.UpdateThreadRequestSchema, { threadId, permissionMode }),
            "delegated",
          ),
        }),
      ),

    updateTurnPermissions: (request) =>
      guard(async () =>
        create(ui.UpdateTurnPermissionsResponseSchema, { turn: await core.updateTurnPermissions(request) }),
      ),
  };
}
