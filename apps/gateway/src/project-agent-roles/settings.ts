import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import { PLAIN } from "../api/routed-context.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { coreSettings } from "../core/core-settings.ts";
import type { GatewayCore } from "../core/core.ts";

/** Read both policies from the same database snapshot. Selection and discovery must see changes immediately. */
export async function projectAgentRolesEnabled(core: GatewayCore, projectId: string): Promise<boolean> {
  if (!PLAIN.test(projectId)) return false;
  const owner = core[coreState].options.userId;
  const defaults = await coreSettings(core, (store) => store.projectThreadDefaults(owner, projectId));

  return defaults?.project
    ? effectiveThreadDefaults(defaults.user, defaults.project).agentRolesEnabled === true
    : false;
}

export async function requireProjectAgentRoles(core: GatewayCore, projectId: string): Promise<void> {
  if (!(await projectAgentRolesEnabled(core, projectId)))
    throw new InvalidError("Project agent roles are disabled. Enable Agent roles in the project settings to use them.");
}
