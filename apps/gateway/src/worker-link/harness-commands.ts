import { PermissionMode, Provider, ui } from "@canopy/contracts";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { harnessName, permissionGuidance, supportsThreadPermission } from "@canopy/domain/harnesses";
import {
  ACP_CLI_UPDATES_CAPABILITY,
  ACP_THREADS_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
  PROJECT_AGENT_TOOL_POLICY_CAPABILITY,
} from "@canopy/domain/release/protocol";
import type { CommandInit } from "./connection.ts";

export function harnessUpdateRequired(provider: Provider | undefined, capabilities: readonly string[]) {
  if (provider === Provider.ANTIGRAVITY && !capabilities.includes(ANTIGRAVITY_ACP_CAPABILITY))
    return "Update this worker to run Antigravity threads.";

  if (provider === Provider.ACP && !capabilities.includes(ACP_THREADS_CAPABILITY))
    return "Update this worker to run configured ACP agents.";

  return undefined;
}

const placementProblem = "Choose an ACP agent enabled on a worker you own.";

type ProjectToolPolicy = MessageInitShape<typeof ui.ProjectAgentToolPolicySchema>;

export function projectAgentToolPolicyProblem(
  provider: Provider | undefined,
  policy: ProjectToolPolicy | undefined,
  capabilities: readonly string[],
): string | undefined {
  if (!policy || !(policy.hasTools || policy.tools?.length || policy.disallowedTools?.length || policy.skills?.length))
    return;

  if (provider !== Provider.CLAUDE) return "This role requires a Claude agent to apply its tools or skills.";

  if (!capabilities.includes(PROJECT_AGENT_TOOL_POLICY_CAPABILITY))
    return "Update this worker to apply the project role's tools or skills.";

  return undefined;
}

/** Delivery, including outbox replay, uses the current connection's capabilities and assigned executables. */
export function harnessCommandProblem(
  kind: CommandInit,
  capabilities: readonly string[],
  acpProfiles: ReadonlyMap<string, boolean>,
): string | undefined {
  if (kind.case === "installCli") {
    const { provider, toolId, expectedSource } = kind.value;

    if (provider !== Provider.ACP && (toolId || expectedSource)) return "Choose a built-in CLI without an ACP profile.";

    if (provider !== Provider.ACP && provider !== Provider.ANTIGRAVITY) return undefined;

    if (!capabilities.includes(ACP_CLI_UPDATES_CAPABILITY)) return "Update this worker to manage this CLI.";

    if (provider === Provider.ACP && (!expectedSource || !acpProfiles.get(toolId ?? ""))) return placementProblem;

    return undefined;
  }

  if (kind.case === "prepareThreadProvider") {
    const { source, target } = kind.value;

    const update =
      projectAgentToolPolicyProblem(source?.provider, source?.agentToolPolicy, capabilities) ??
      projectAgentToolPolicyProblem(target?.provider, target?.agentToolPolicy, capabilities) ??
      harnessUpdateRequired(source?.provider, capabilities) ??
      harnessUpdateRequired(target?.provider, capabilities);

    if (update) return update;

    // A disabled source can still release its session when switching to a working agent.
    if (source?.provider === Provider.ACP && !acpProfiles.has(source.providerProfileId ?? "")) return placementProblem;

    if (target?.provider === Provider.ACP && !acpProfiles.get(target.providerProfileId ?? "")) return placementProblem;

    if (target?.provider === Provider.ACP && target.sandboxProfile)
      return "ACP agents do not support sandbox profiles.";

    if (
      target?.provider &&
      !supportsThreadPermission(target.provider, target.permissionMode ?? PermissionMode.UNSPECIFIED)
    )
      return permissionGuidance(target.provider);

    return undefined;
  }

  const spec =
    kind.case === "createThread" || kind.case === "startTurn"
      ? (kind.value.profiledThread?.thread ?? kind.value.thread)
      : kind.case === "setGoal" || kind.case === "rewindThread"
        ? kind.value.thread
        : undefined;

  const provider = spec?.provider ?? ("provider" in kind.value ? kind.value.provider : undefined);
  const policyProblem = projectAgentToolPolicyProblem(provider, spec?.agentToolPolicy, capabilities);

  if (policyProblem) return policyProblem;

  if (provider !== Provider.ANTIGRAVITY && provider !== Provider.ACP) return undefined;
  const update = harnessUpdateRequired(provider, capabilities);

  if (update) return update;
  const name = harnessName(provider);

  if (kind.case === "getProviderAccounts" && provider === Provider.ANTIGRAVITY) return undefined;

  if (kind.case === "listModels" || kind.case === "listMentionCatalog") {
    if (
      provider === Provider.ACP &&
      !(kind.case === "listModels" && !kind.value.profileId
        ? [...acpProfiles.values()].some(Boolean)
        : acpProfiles.get(kind.value.profileId ?? ""))
    )
      return placementProblem;

    return undefined;
  }

  if (kind.case !== "createThread" && kind.case !== "startTurn") return `${name} does not support this operation.`;

  if (kind.case === "createThread" && kind.value.fork) return `${name} does not support session forks.`;

  if (kind.value.profiledThread || spec?.sandboxProfile) return `${name} does not support sandbox profiles.`;

  const mode =
    (kind.case === "startTurn" && kind.value.permissionMode) || spec?.permissionMode || PermissionMode.UNSPECIFIED;

  if (!supportsThreadPermission(provider, mode)) return permissionGuidance(provider);

  if (provider === Provider.ACP && !acpProfiles.get(spec?.providerProfileId ?? "")) return placementProblem;

  return undefined;
}
