import { create, toJson } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { MentionKind, MentionSchema, Provider, ui, type Mention } from "@canopy/contracts";
import {
  agentKey,
  findSpawnModel,
  resolveSpawnTarget,
  type AgentBusArgs,
  type SpawnInstance,
  type SpawnTarget,
} from "@canopy/domain";
import { harnessOf, providerOf } from "@canopy/domain/harnesses";
import { ownWorkspace } from "../worktrees/core-worktrees.ts";
import { getCheckoutProjectAgentRoles, getProjectAgentRoles } from "../project-agent-roles/catalog.ts";
import { projectAgentRolesEnabled, requireProjectAgentRoles } from "../project-agent-roles/settings.ts";
import { projectAgentToolPolicyProblem } from "../worker-link/harness-commands.ts";
import { threadSandbox } from "../store/thread-sandbox.ts";
import { canDelegateWithAgentRole, type ThreadAgentRoleSnapshot } from "../store/thread-agent-role.ts";
import type { ThreadRow } from "../store/rows.ts";
import { BusRefusal } from "./agent-bus-context.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError, UnavailableError } from "./core-context.ts";
import { coreSpawnInstances } from "./core-models.ts";
import type { GatewayCore } from "./core.ts";

export const hasProjectRoleMention = (mentions: readonly Mention[] | undefined) =>
  mentions?.some((mention) => mention.kind === MentionKind.AGENT_ROLE) ?? false;

export { requireProjectAgentRoles } from "../project-agent-roles/settings.ts";

function snapshot(role: ui.ProjectAgentRole): ThreadAgentRoleSnapshot {
  return {
    agentRole: role.slug,
    agentRoleInstructions: role.instructions,
    ...(role.agentToolPolicy && { agentToolPolicy: toJson(ui.ProjectAgentToolPolicySchema, role.agentToolPolicy) }),
  };
}

function runnableRole(catalogue: ui.GetProjectAgentRolesResponse, slug: string, use: "mainAgent" | "subagent") {
  const role = catalogue.roles.find((item) => item.slug === slug);

  if (!role) {
    const issue = catalogue.issues.find((item) => item.slug === slug);

    throw new InvalidError(issue?.message || `Project role "${slug}" is no longer available in this checkout.`);
  }

  if (!role[use] || role.launchError)
    throw new InvalidError(role.launchError || `Project role "${role.name}" is unavailable for this type of thread.`);

  return role;
}

export function assertProjectAgentToolPolicy(
  core: GatewayCore,
  workerId: string | null,
  provider: Provider,
  policy: ui.ProjectAgentToolPolicy | undefined,
) {
  const capabilities = core.link.connections.get(workerId ?? "")?.hello.capabilities ?? [];
  const problem = projectAgentToolPolicyProblem(provider, policy, capabilities);

  if (problem) throw new InvalidError(problem);
}

function resolvedRoleTarget(
  role: ui.ProjectAgentRole,
  args: Parameters<typeof resolveSpawnTarget>[0],
  base: SpawnTarget,
  instances: readonly SpawnInstance[] | undefined,
) {
  // An explicit provider or model selection may displace a default defined for a different profile or model.
  const bound = role.provider && resolveSpawnTarget({ provider: role.provider }, base, instances);
  const selected = args.provider && resolveSpawnTarget({ provider: args.provider }, base, instances);

  const sameProfile =
    !args.provider ||
    !role.provider ||
    (bound && selected && bound.ok && selected.ok && agentKey(bound.target) === agentKey(selected.target));

  const model = args.model || (sameProfile ? role.model : "");

  const chosen = args.provider || role.provider || (model && inferredProvider(base, instances ?? [], model));
  const settings = { provider: chosen || undefined, model: model || undefined, service_tier: args.service_tier };
  const requestBase = model && model !== base.model ? { ...base, effort: "" } : base;
  const resolved = resolveSpawnTarget(settings, requestBase, instances);

  if (!resolved.ok) throw new InvalidError(resolved.reason);
  const { target } = resolved;

  const instance = instances?.find((item) => item.harness === target.harness && item.id === target.instance);

  if (!instance?.available) throw new InvalidError(`Provider ${agentKey(target)} is unavailable on this worker.`);

  const configuredModel = findSpawnModel(instance, target.model);

  const keepsRoleModel =
    !args.model ||
    !role.model ||
    args.model === role.model ||
    (configuredModel && configuredModel === findSpawnModel(instance, role.model));

  const roleEffort = sameProfile && keepsRoleModel ? role.effort : "";
  const effort = args.effort || (configuredModel?.efforts.length === 0 ? "" : roleEffort);

  if (args.effort && instance.complete && configuredModel?.efforts.length === 0)
    throw new InvalidError(`Model "${configuredModel.id}" does not offer a reasoning effort on ${agentKey(target)}.`);

  if (effort && configuredModel?.efforts.length && !configuredModel.efforts.includes(effort))
    throw new InvalidError(
      `Model "${configuredModel.id}" supports ${configuredModel.efforts.join(", ")} effort, not "${effort}".`,
    );

  if (!effort) return configuredModel?.efforts.length === 0 ? { ...target, effort: "" } : target;
  const withEffort = resolveSpawnTarget({ ...settings, effort }, requestBase, instances);

  if (!withEffort.ok) throw new InvalidError(withEffort.reason);

  return withEffort.target;
}

function inferredProvider(base: SpawnTarget, instances: readonly SpawnInstance[], model: string) {
  const matching = instances.filter((instance) => instance.available && findSpawnModel(instance, model));

  const current = matching.find(
    (instance) => agentKey({ harness: instance.harness, instance: instance.id }) === agentKey(base),
  );

  if (current) return agentKey(base);
  const choices = matching.map((instance) => agentKey({ harness: instance.harness, instance: instance.id }));

  if (choices.length === 1) return choices[0];

  if (!choices.length) throw new InvalidError(`No available provider offers "${model}".`);

  throw new InvalidError(`Choose a provider for "${model}": ${choices.join(", ")}.`);
}

export async function prepareCreationAgentRole(core: GatewayCore, request: ui.CreateThreadRequest) {
  if (!request.agentRole) return;
  const { project, workspace } = await ownWorkspace(core, request.workspaceId);

  if (project.id !== request.projectId || project.kind === "scratch")
    throw new InvalidError("Choose a project workspace to use an agent role.");

  const parent = request.parentThreadId ? await coreRun(core, (s) => s.thread(request.parentThreadId)) : undefined;

  if (parent && (parent.owner_user_id !== core[coreState].options.userId || parent.workspace_id !== workspace.id))
    throw new InvalidError("The parent thread must belong to this project workspace.");
  const inherited = parent && (!request.workspaceMode || request.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT);

  const scope = {
    workspaceId: workspace.id,
    ...(inherited && { threadId: parent?.id }),
    ...([ui.WorkspaceMode.EXISTING_WORKTREE, ui.WorkspaceMode.NEW_WORKTREE].includes(request.workspaceMode) && {
      worktreeId: request.worktreeId,
    }),
  };

  const options = { slug: request.agentRole };

  const catalogue =
    request.workspaceMode === ui.WorkspaceMode.NEW_WORKTREE
      ? await getCheckoutProjectAgentRoles(
          core,
          {
            projectId: project.id,
            workerId: workspace.workerId,
            checkout: request.cwd,
          },
          options,
        )
      : await getProjectAgentRoles(core, scope, options);

  const role = runnableRole(catalogue, request.agentRole, parent ? "subagent" : "mainAgent");
  const instances = await coreSpawnInstances(core, workspace.workerId);
  const explicit = harnessOf(request.provider);
  const base = explicit ?? harnessOf(providerOf(parent?.provider)) ?? "codex";

  const target = resolvedRoleTarget(
    role,
    {
      provider: (explicit && agentKey({ harness: explicit, instance: request.providerProfileId })) || undefined,
      model: request.model || undefined,
      effort: request.effort || undefined,
    },
    {
      harness: base,
      instance: parent?.provider_profile_id ?? "native",
      model: parent?.settings.model ?? "",
      effort: parent?.settings.effort ?? "",
    },
    instances,
  );

  const provider = providerOf(target.harness);
  assertProjectAgentToolPolicy(core, workspace.workerId, provider, role.agentToolPolicy);

  return {
    role: snapshot(role),
    request: {
      ...request,
      provider,
      providerProfileId: target.instance,
      model: target.model,
      effort: target.effort,
    },
  };
}

function canDelegate(row: ThreadRow) {
  return (
    row.runtime === "worker" &&
    row.project_kind === "project" &&
    row.workspace_id &&
    row.depth === 0 &&
    !row.remote_parent_ref &&
    !row.archived_at &&
    !row.deleted_at &&
    !threadSandbox(row) &&
    canDelegateWithAgentRole(row.settings)
  );
}

export async function cataloguedSubagentRoles(core: GatewayCore, caller: ThreadRow) {
  if (!canDelegate(caller) || !(await projectAgentRolesEnabled(core, caller.project_id))) return {};

  try {
    const catalogue = await getProjectAgentRoles(
      core,
      { workspaceId: caller.workspace_id ?? "", threadId: caller.id },
      { metadataOnly: true },
    );

    const roles = catalogue.roles
      .filter((role) => role.subagent && !role.launchError)
      .map((role) => ({
        slug: role.slug,
        name: role.name,
        description: role.description,
        ...(role.provider && { provider: role.provider }),
        ...(role.model && { model: role.model }),
        ...(role.effort && { effort: role.effort }),
      }));

    if (!roles.length) return {};

    return {
      project_roles: roles,
      project_role_note: "Delegate to a project role by passing its slug as role in spawn_thread.",
    };
  } catch (error) {
    if (error instanceof InvalidError || error instanceof UnavailableError || error instanceof ConnectError) return {};
    throw error;
  }
}

export async function resolveSubagentRole(
  core: GatewayCore,
  caller: ThreadRow,
  args: AgentBusArgs["spawn_thread"],
  base: SpawnTarget,
  placement?: ui.CreateThreadRequest,
) {
  if (!args.role) return;

  if (!canDelegate(caller)) throw new BusRefusal("This thread cannot delegate to project roles.");

  try {
    await requireProjectAgentRoles(core, caller.project_id);
    const options = { slug: args.role };
    const inherit = !placement?.workspaceMode || placement.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT;

    const catalogue =
      placement?.workspaceMode === ui.WorkspaceMode.NEW_WORKTREE
        ? await getCheckoutProjectAgentRoles(
            core,
            { projectId: caller.project_id, workerId: caller.worker_id ?? "", checkout: placement.cwd },
            options,
          )
        : await getProjectAgentRoles(
            core,
            { workspaceId: caller.workspace_id ?? "", ...(inherit && { threadId: caller.id }) },
            options,
          );

    const role = runnableRole(catalogue, args.role, "subagent");
    const target = resolvedRoleTarget(role, args, base, await coreSpawnInstances(core, caller.worker_id));
    assertProjectAgentToolPolicy(core, caller.worker_id, providerOf(target.harness), role.agentToolPolicy);

    return { role: snapshot(role), target };
  } catch (error) {
    if (error instanceof InvalidError || error instanceof UnavailableError) throw new BusRefusal(error.message);

    if (error instanceof ConnectError && error.code !== Code.Internal) throw new BusRefusal(error.rawMessage);
    throw error;
  }
}

export interface RoleMentionScope {
  id?: string;
  projectId?: string;
  workspaceId?: string;
  worktreeId?: string;
  noRoleDelegation?: boolean;
}

export async function agentRoleMentions(
  core: GatewayCore,
  scope: RoleMentionScope,
  text: string,
  mentions: readonly Mention[],
) {
  if (!mentions.length) return new Map<number, Mention>();

  const { id } = scope;
  const thread = id ? await coreRun(core, (s) => s.thread(id)) : undefined;

  if (thread && thread.owner_user_id !== core[coreState].options.userId) throw new InvalidError("Thread unavailable.");

  const projectId =
    thread?.project_id ?? scope.projectId ?? (await ownWorkspace(core, scope.workspaceId ?? "")).project.id;

  await requireProjectAgentRoles(core, projectId);

  if (scope.noRoleDelegation || (thread && !canDelegate(thread)))
    throw new InvalidError("This thread cannot delegate to project roles.");

  const catalogue = await getProjectAgentRoles(
    core,
    {
      threadId: scope.id ?? "",
      workspaceId: scope.workspaceId ?? "",
      worktreeId: scope.worktreeId ?? "",
    },
    { metadataOnly: true },
  );

  return new Map(
    mentions.map((mention) => {
      const role = runnableRole(catalogue, mention.name, "subagent");
      const marker = text.slice(mention.start, mention.end);

      if (marker !== `@${role.name}` && marker !== `@${role.slug}`)
        throw new InvalidError("An agent role mention changed. Select the role again.");

      return [
        mention.start,
        create(MentionSchema, {
          kind: MentionKind.AGENT_ROLE,
          name: role.slug,
          label: marker.slice(1),
          source: "project",
          start: mention.start,
          end: mention.end,
        }),
      ];
    }),
  );
}
