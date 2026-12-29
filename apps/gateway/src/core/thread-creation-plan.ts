import { create } from "@bufbuild/protobuf";
import { type Provider, ui } from "@canopy/contracts";
import { providerOf } from "../store/instance-config.ts";
import { readForkPoint } from "../store/thread-creation-admission.ts";
import { threadSandbox, SANDBOX_DERIVATION_UNAVAILABLE } from "../store/thread-sandbox.ts";
import type { AutomatedAccess } from "../store/automated-permissions.ts";
import { modelProblem, serviceTierProblem, toUiThread, turnEffort } from "../store/index.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreCheckFullAccess } from "./full-access.ts";
import { coreCheckProvider } from "./core-threads.ts";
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

/** The native session pins the account. Only model settings from that account can travel with it. */
async function forkModel(
  core: GatewayCore,
  source: ui.Thread,
  provider: Provider,
  profileId: string,
  selection: ui.ThreadProviderSelection | undefined,
) {
  const profile = profileId || "native";

  const matches = (choice: ui.ThreadProviderSelection | ui.Thread) =>
    choice.provider === provider && (choice.providerProfileId || "native") === profile;

  // An explicit choice goes through normal creation validation, including a reset to the profile default.
  if (selection && matches(selection)) return selection;

  if (matches(source)) {
    const { models } = await coreProfileModels(core, { workspaceId: source.workspaceId, provider, profileId });

    // Older clients and views without a composer inherit valid thread defaults. A retired default
    // must not prevent a fork when the owner has since used another model.
    for (const choice of [source, source.pendingProviderSelection ? undefined : source.lastUserTurnChoices]) {
      if (
        choice &&
        !modelProblem(models, provider, profile, choice.model, choice.effort) &&
        !serviceTierProblem(models, choice.model, choice.serviceTier)
      )
        return choice;
    }
  }

  return { model: "", effort: "", serviceTier: "" };
}

/** "Fork from here" creates a main thread in the source directory. The store checks the turn again at insert. */
async function forkRequest(
  core: GatewayCore,
  request: ui.CreateThreadRequest,
  automated: boolean,
): Promise<ui.CreateThreadRequest> {
  if (!request.forkThreadId) throw new InvalidError("fork_at_turn_id needs the thread to fork from (fork_thread_id)");
  const from = await coreRun(core, (s) => s.thread(request.forkThreadId));

  if (from.owner_user_id !== core[coreState].options.userId) throw new InvalidError("thread not found");

  if (from.runtime !== "worker" || !from.workspace_id) throw new InvalidError("only threads on a worker can be forked");

  if (threadSandbox(from)) throw new InvalidError(SANDBOX_DERIVATION_UNAVAILABLE);
  const source = toUiThread(from);

  const point = await core[coreState].actions.run(readForkPoint(from.owner_user_id, request));

  const permissionMode = automated ? request.permissionMode : source.permissionMode;

  // The source workspace can be archived and absent from the provider check's project list.
  if (!automated) coreCheckFullAccess(core, from.worker_id, permissionMode);

  const provider = point.switched ? providerOf(point.provider) : source.provider;
  const providerProfileId = point.switched ? point.fork_profile : source.providerProfileId;

  const settings = automated
    ? point.switched
      ? { model: point.model ?? "", effort: point.effort ?? "", serviceTier: point.service_tier ?? "" }
      : source
    : await forkModel(core, source, provider, providerProfileId, request.forkSelection);

  return create(ui.CreateThreadRequestSchema, {
    ...request,
    projectId: from.project_id,
    workspaceId: from.workspace_id,
    cwd: from.cwd ?? "",
    provider,
    providerProfileId,
    model: settings.model,
    effort: settings.effort,
    serviceTier: settings.serviceTier,
    permissionMode,
    instructions: from.settings.instructions ?? "",
    fork: false,
    title: request.title.trim() || `Fork of ${from.title}`,
    // The fork works in the source's worktree (docs/worktrees.md).
    workspaceMode: from.worktree_id ? ui.WorkspaceMode.EXISTING_WORKTREE : ui.WorkspaceMode.CHECKOUT,
    worktreeId: from.worktree_id ?? "",
  });
}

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
    input.forkAtTurnId && !input.parentThreadId ? await forkRequest(core, input, automated !== undefined) : input;

  return core.worktrees.resolveWorkspaceMode(source);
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
