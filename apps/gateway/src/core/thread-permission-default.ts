import { PermissionMode } from "@canopy/contracts";
import { permissionRank } from "@canopy/domain";
import { busPermissionMode } from "../store/agent-bus-types.ts";
import type { ThreadRow } from "../store/rows.ts";
import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import { coreState, InvalidError } from "./core-context.ts";
import { coreSettings } from "./core-settings.ts";
import type { GatewayCore } from "./core.ts";

export async function defaultThreadPermission(
  core: GatewayCore,
  projectId: string,
): Promise<PermissionMode | undefined> {
  const owner = core[coreState].options.userId;
  const defaults = await coreSettings(core, (store) => store.projectThreadDefaults(owner, projectId.toLowerCase()));

  if (!defaults) return;

  return effectiveThreadDefaults(defaults.user, defaults.project).permissionMode || PermissionMode.ASK;
}

export const DELEGATED_TASK_LIMIT = "Change this delegated task's permissions in Canopy.";
export const DELEGATED_DEFAULT_LIMIT = "The requested permissions exceed the project's effective thread default.";

/** Called inside the same locked update as the change to future turns. */
export async function checkDelegatedPermission(core: GatewayCore, thread: ThreadRow, mode?: PermissionMode) {
  if (!mode || !PermissionMode[mode]) throw new InvalidError("Choose a supported thread permission mode.");
  const requested = permissionRank(busPermissionMode(PermissionMode[mode]));

  if (requested <= permissionRank(busPermissionMode(thread.settings.permissionMode))) return;

  // A bot, parent thread or schedule may have set a lower ceiling for its own task.
  if (thread.kind === "side" || thread.origin !== "user" || thread.remote_parent_ref || thread.started_by_bot)
    throw new InvalidError(DELEGATED_TASK_LIMIT);

  const ceiling = await defaultThreadPermission(core, thread.project_id);

  if (ceiling === undefined) throw new InvalidError("project not found");

  if (requested > permissionRank(busPermissionMode(PermissionMode[ceiling])))
    throw new InvalidError(DELEGATED_DEFAULT_LIMIT);
}
