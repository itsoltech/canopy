import type { ui } from "@canopy/contracts";
import { resolveWorkspaceMode } from "../worktrees/core-worktrees.ts";
import { threadSandbox, SANDBOX_DERIVATION_UNAVAILABLE } from "../store/thread-sandbox.ts";
import type { AutomatedAccess } from "../store/automated-permissions.ts";
import { turnEffort } from "../store/index.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreCheckProvider, coreForkRequest } from "./core-threads.ts";
import { checkCreationInput } from "./thread-creation-input.ts";
import { coreCheckModel, coreProfileModels } from "./core-models.ts";
import type { GatewayCore } from "./core.ts";
import { checkAdvisorPlacement } from "./thread-advisor.ts";
import { inheritThreadServiceTier } from "./thread-service-tier.ts";
import {
  hasProjectRoleMention,
  prepareCreationAgentRole,
  requireProjectAgentRoles,
} from "./thread-project-agent-roles.ts";

async function checkPlacement(core: GatewayCore, request: ui.CreateThreadRequest, automated?: AutomatedAccess) {
  const input = {
    ...request,
    projectId: request.projectId.toLowerCase(),
    workspaceId: request.workspaceId.toLowerCase(),
    parentThreadId: request.parentThreadId.toLowerCase(),
    forkThreadId: request.forkThreadId.toLowerCase(),
    forkAtTurnId: request.forkAtTurnId.toLowerCase(),
  };

  if (input.parentThreadId) {
    const parent = await coreRun(core, (s) => s.thread(input.parentThreadId));

    if (parent.owner_user_id === core[coreState].options.userId && threadSandbox(parent))
      throw new InvalidError(SANDBOX_DERIVATION_UNAVAILABLE);
  }

  const source =
    input.forkAtTurnId && !input.parentThreadId ? await coreForkRequest(core, input, automated !== undefined) : input;

  return resolveWorkspaceMode(core, source);
}

async function resolveCreationRole(core: GatewayCore, scoped: ui.CreateThreadRequest, automated?: AutomatedAccess) {
  const selection = await prepareCreationAgentRole(core, scoped);
  const asked = await inheritThreadServiceTier(core, selection?.request ?? scoped);

  await coreCheckProvider(core, asked, automated !== undefined);
  await checkAdvisorPlacement(core, asked.advisor, asked.workspaceId);

  const where = { workspaceId: asked.workspaceId, provider: asked.provider, profileId: asked.providerProfileId };
  await coreCheckModel(core, where, asked.model, asked.effort, asked.serviceTier);
  const effort = turnEffort((await coreProfileModels(core, where)).models, asked.model, asked.effort);

  return { request: effort === asked.effort ? asked : { ...asked, effort }, role: selection?.role };
}

export async function planCreation(core: GatewayCore, input: ui.CreateThreadRequest, automated?: AutomatedAccess) {
  const scoped = await checkPlacement(core, input, automated);

  if (scoped.agentRole || hasProjectRoleMention(scoped.initialMentions))
    await requireProjectAgentRoles(core, scoped.projectId);

  const { request: asked, role } = await resolveCreationRole(core, scoped, automated);
  const sandbox = await checkCreationInput(core, asked);

  return { request: asked, role, sandbox };
}

export type CreationPlan = Awaited<ReturnType<typeof planCreation>>;
