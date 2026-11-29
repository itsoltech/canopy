import type { ThreadRow } from "./rows.ts";
import { fromJson } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

export const FORK_ROLE_UNAVAILABLE =
  "A native fork must keep the source session's agent role. Start a fresh thread to choose a role.";

export type ThreadAgentRoleSnapshot = Pick<
  ThreadRow["settings"],
  "agentRole" | "agentRoleInstructions" | "agentToolPolicy"
>;

/** Roles are immutable for an admitted thread; its agent settings carry the admitted definition. */
export function preservedThreadAgentRole(thread?: Pick<ThreadRow, "settings">): ThreadAgentRoleSnapshot | undefined {
  const role = thread?.settings;

  if (!role?.agentRole) return;

  const { agentRole, agentRoleInstructions, agentToolPolicy } = role;

  return {
    agentRole,
    ...(agentRoleInstructions !== undefined && { agentRoleInstructions }),
    ...(agentToolPolicy !== undefined && { agentToolPolicy }),
  };
}

function agentToolPolicy(settings: ThreadAgentRoleSnapshot): ui.ProjectAgentToolPolicy | undefined {
  const policy = settings.agentToolPolicy;

  return policy ? fromJson(ui.ProjectAgentToolPolicySchema, policy) : undefined;
}

export const threadAgentToolPolicy = (thread: Pick<ThreadRow, "settings">) => agentToolPolicy(thread.settings);

export function canDelegateWithAgentRole(settings: ThreadAgentRoleSnapshot) {
  const policy = agentToolPolicy(settings);

  return !policy?.hasTools && !policy?.tools.length && !policy?.disallowedTools.length;
}
