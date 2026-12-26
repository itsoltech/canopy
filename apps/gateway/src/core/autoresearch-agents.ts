import { create } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import type { ResearchRun } from "@canopy/domain/autoresearch";
import { providerOf } from "@canopy/domain/harnesses";
import { requireAssignedAgent } from "./autoresearch-agents-catalog.ts";
import { researchPrompt } from "./autoresearch-prompts.ts";
import { researchMemory } from "./autoresearch-memory.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import type { ResearchState } from "./autoresearch-state.ts";

export { resolveAgents, verifyAgents } from "./autoresearch-agents-catalog.ts";

function speakingRole({ implementing, phase }: ResearchRun) {
  return implementing ? "implementer" : phase === "review" ? "reviewer" : "researcher";
}

function assignment(run: ResearchRun) {
  const { config } = run;

  if (!config.autoAgents) return;
  const role = speakingRole(run);
  const agent = config.assignments?.find((item) => item.role === role);

  if (!agent) throw new InvalidError("This role has no assigned agent. Validate the setup again.");

  return agent;
}

function manualAgent({ config, implementing, phase }: ResearchRun) {
  const review = phase === "review";
  const model = implementing ? config.implementerModel : review ? config.reviewerModel : undefined;
  const effort = implementing ? config.implementerEffort : review ? config.reviewerEffort : undefined;

  return {
    provider: config.provider,
    profileId: config.profileId,
    model: model || config.model,
    effort: effort || config.effort || "",
  };
}

export function agentThread({ run }: ResearchState) {
  if (run.implementing) return run.implementerThreadId ?? "";

  return run.phase === "review" ? run.reviewThreadId : run.threadId;
}

export async function checkThread(core: GatewayCore, state: ResearchState, id: string) {
  const thread = await coreRun(core, (store) => store.thread(id));
  const { config } = state.run;
  const agent = assignment(state.run);
  const { provider, profileId } = agent ?? config;

  if (
    thread.owner_user_id !== core[coreState].options.userId ||
    thread.autoresearch_id !== state.run.id.toLowerCase() ||
    thread.autoresearch_role !== speakingRole(state.run) ||
    thread.archived_at ||
    thread.deleted_at ||
    thread.worker_id !== state.workerId ||
    thread.workspace_id !== config.workspaceId ||
    thread.project_id !== config.projectId ||
    thread.transfer_pending_id ||
    thread.rewind_pending_id ||
    thread.pending_provider_selection ||
    providerOf(thread.provider) !== provider ||
    (thread.provider_profile_id || "native") !== (profileId || "native") ||
    (agent &&
      (thread.settings.model !== agent.model ||
        (thread.settings.effort ?? "") !== agent.effort ||
        (thread.settings.serviceTier && thread.settings.serviceTier !== "default") ||
        thread.settings.permissionMode !== "ASK"))
  )
    throw new InvalidError("The research thread changed. Check its workspace and agent before starting another run.");
}

export async function sendTurn(core: GatewayCore, previous: ResearchState): Promise<ResearchState> {
  const queuedProposal =
    previous.run.phase === "research" && !previous.run.implementing && !previous.repair
      ? !!previous.run.queuedHypotheses?.length
      : previous.queuedProposal;

  const state = { ...previous, queuedProposal };
  const { run, requestId } = state;
  const { projectId, workspaceId } = run.config;
  const review = run.phase === "review";
  const agent = assignment(run);
  const { provider, profileId, model, effort } = agent ?? manualAgent(run);

  const text = researchPrompt(state, await researchMemory(core, state));
  const existing = agentThread(state);
  const selection = { model, effort, permissionMode: PermissionMode.ASK, clientRequestId: requestId };
  let threadId = existing;

  if (!threadId) {
    if (agent) await requireAssignedAgent(core, state, agent);

    const title =
      (run.implementing ? "Implement · " : review ? "Review · " : "Research · ") +
      run.config.question.replace(/\s+/g, " ").trim().slice(0, 100);

    // Worktree preparation can outlast a catalog or profile change. Admit the first automatic
    // turn separately so it gets the same fresh checks and explicit model as subsequent turns.
    const thread = await core.createThread(
      create(ui.CreateThreadRequestSchema, {
        ...selection,
        projectId,
        workspaceId,
        provider,
        providerProfileId: profileId,
        title,
        initialMessage: agent ? "" : text,
        workspaceMode: state.scratch ? ui.WorkspaceMode.CHECKOUT : ui.WorkspaceMode.NEW_WORKTREE,
        baseRef: run.revision || (state.scratch ? "" : "HEAD"),
      }),
      undefined,
      false,
      { research: { role: speakingRole(run), runId: run.id } },
    );

    if (thread.autoresearchId !== run.id.toLowerCase() || thread.autoresearchRole !== speakingRole(run))
      throw new InvalidError("The agent thread doesn’t belong to this run. Start a new run.");

    threadId = thread.id;
  }

  if (existing || agent) {
    // sendMessage can follow a queued provider switch. Check the binding in the admission transaction.
    await core[coreState].actions.transaction(async () => {
      if (agent) await requireAssignedAgent(core, state, agent);
      await checkThread(core, state, threadId);
      await core.sendMessage(
        create(ui.SendMessageRequestSchema, {
          ...selection,
          threadId,
          text,
          delivery: ui.MessageDelivery.QUEUE,
        }),
      );
    });
  }

  if (existing) return { ...state, sent: true };

  return {
    ...state,
    sent: true,
    run: run.implementing
      ? { ...run, implementerThreadId: threadId }
      : review
        ? { ...run, reviewThreadId: threadId }
        : { ...run, threadId },
  };
}
