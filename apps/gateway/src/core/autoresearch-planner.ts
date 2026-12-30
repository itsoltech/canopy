import { create } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import {
  researchConfig,
  researchTextLimit,
  type ResearchConfig,
  type ResearchPlanReply,
} from "@canopy/domain/autoresearch";
import { providerOf } from "@canopy/domain/harnesses";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { Schema } from "effect";
import { BusRefusal, WorkerQueryError } from "../errors.ts";
import { insertResearchPlan, researchPlan } from "../store/autoresearch-planner.ts";
import { researchPlacement, researchReply } from "../store/autoresearch-work.ts";
import { plannerPrompt, plannerReply } from "./autoresearch-planner-message.ts";
import { preview } from "./autoresearch-prompts.ts";
import { researchTarget } from "./autoresearch-target.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreCheckModel } from "./core-models.ts";
import { coreCheckProvider } from "./core-threads.ts";
import type { GatewayCore } from "./core.ts";
import { createThreadWithAgentTurn } from "./create-thread.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";

const uuid = Schema.String.check(Schema.isUUID());
const validId = Schema.is(uuid);

const draft = Schema.Struct({
  config: researchConfig,
  message: Schema.String.check(Schema.isMaxLength(researchTextLimit)),
  threadId: Schema.optional(uuid),
});

const savedPlan = Schema.Struct({
  input: draft,
  requestId: uuid,
  workerId: uuid,
  rootPath: Schema.String,
  cwd: Schema.String,
  worktreeId: Schema.String,
});

const parseDraft = Schema.decodeSync(Schema.fromJsonString(draft));
const parseSaved = Schema.decodeSync(Schema.fromJsonString(savedPlan));
const parseSelection = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ threadId: uuid })));

type Draft = typeof draft.Type;

type Saved = typeof savedPlan.Type;

const unavailable = () => new InvalidError("Canopy couldn’t find this planning thread. Start a new plan.");
const changed = () => new InvalidError("The planning thread or its settings changed. Start a new plan.");

function read<T>(decode: (json: string) => T, json: string) {
  try {
    return decode(json);
  } catch {
    throw new InvalidError("Canopy couldn’t read the plan. Check the draft and try again.");
  }
}

function planInput(json: string): Draft {
  const input = read(parseDraft, json);
  const { config, message } = input;

  if (!message.trim()) throw new InvalidError("Enter a message to plan your research.");

  const profileId = config.profileId || "native";

  if (!validId(config.projectId) || !validId(config.workspaceId) || !profileId.trim() || !config.model.trim())
    throw new InvalidError("Choose a project, workspace, agent and model to plan your research.");

  return { ...input, config: { ...config, profileId } };
}

async function findPlan(core: GatewayCore, key: { id: string } | { threadId: string }) {
  const { actions, options } = core[coreState];
  const row = await actions.run(researchPlan(options.userId, key));

  if (!row) return;

  return { threadId: row.threadId, creationFailed: !!row.creationFailed, saved: read(parseSaved, row.configJson) };
}

async function savePlan(core: GatewayCore, id: string, threadId: string, plan: Saved) {
  const { actions, options } = core[coreState];

  const inserted = await actions.run(
    insertResearchPlan(options.userId, id, { threadId, configJson: JSON.stringify(plan) }),
  );

  if (!inserted) throw changed();

  return threadId;
}

async function checkThread(core: GatewayCore, threadId: string, saved: Saved, config: ResearchConfig) {
  const original = saved.input.config;

  if (
    original.projectId !== config.projectId ||
    original.workspaceId !== config.workspaceId ||
    original.provider !== config.provider ||
    original.profileId !== config.profileId ||
    original.model !== config.model
  )
    throw changed();

  const thread = await coreRun(core, (store) => store.thread(threadId, true));

  if (
    thread.owner_user_id !== core[coreState].options.userId ||
    thread.autoresearch_role !== "planner" ||
    thread.archived_at ||
    thread.deleted_at ||
    thread.transfer_pending_id ||
    thread.rewind_pending_id ||
    thread.pending_provider_selection ||
    thread.worker_id !== saved.workerId ||
    thread.project_id !== config.projectId ||
    thread.workspace_id !== config.workspaceId ||
    thread.cwd !== saved.cwd ||
    (thread.worktree_id ?? "") !== saved.worktreeId ||
    thread.worktree?.removed_at ||
    providerOf(thread.provider) !== config.provider ||
    (thread.provider_profile_id || "native") !== config.profileId ||
    thread.settings.model !== config.model ||
    thread.settings.permissionMode !== "ASK"
  )
    throw changed();
}

async function replay(core: GatewayCore, id: string, input: Draft) {
  const existing = await findPlan(core, { id });

  if (!existing) return;

  if (JSON.stringify(existing.saved.input) !== JSON.stringify(input))
    throw new InvalidError("This request already sent a different message. Send a new message.");
  await checkThread(core, existing.threadId, existing.saved, input.config);

  return existing.threadId;
}

async function sendPlan(core: GatewayCore, id: string, input: Draft) {
  const { actions, options } = core[coreState];
  const { config, threadId, message } = input;
  const { projectId, workspaceId, provider, profileId, model, effort } = config;
  await requireThreadModule(core);
  const existing = await replay(core, id, input);

  if (existing) return existing;
  const { workerId, rootPath, scratch } = await researchTarget(core, config, undefined, true);

  // Keep the public retry key separate from client request IDs supplied to ordinary thread APIs.
  const requestId = Bun.randomUUIDv7();
  const binding = { input, requestId, workerId, rootPath };
  const text = plannerPrompt(config, message);
  const selection = { model, effort: effort ?? "", permissionMode: PermissionMode.ASK, clientRequestId: requestId };

  const request = create(ui.CreateThreadRequestSchema, {
    ...selection,
    projectId,
    workspaceId,
    provider,
    providerProfileId: profileId,
    title: "Plan research · " + preview(message, 100),
    initialMessage: text,
    workspaceMode: scratch ? ui.WorkspaceMode.CHECKOUT : ui.WorkspaceMode.NEW_WORKTREE,
    baseRef: scratch ? "" : "HEAD",
  });

  const authorizeAndReplay = async () => {
    await requireThreadModule(core);
    const previous = await replay(core, id, input);

    if (previous) return previous;

    if (!(await actions.run(researchPlacement(options.userId, workerId, rootPath, config)))) throw changed();
    await coreCheckProvider(core, request, true);
    await coreCheckModel(core, { workspaceId, provider, profileId }, model, effort ?? "");

    return undefined;
  };

  if (threadId)
    return actions.transaction(async () => {
      const previous = await authorizeAndReplay();

      if (previous) return previous;
      const first = await findPlan(core, { threadId });

      if (!first || first.creationFailed) throw unavailable();
      const { saved } = first;

      if (saved.workerId !== workerId || saved.rootPath !== rootPath) throw changed();
      await checkThread(core, threadId, saved, config);
      await core.sendMessage(
        create(ui.SendMessageRequestSchema, { ...selection, threadId, text, delivery: ui.MessageDelivery.QUEUE }),
      );

      return savePlan(core, id, threadId, { ...binding, cwd: saved.cwd, worktreeId: saved.worktreeId });
    });

  if (!scratch && !core.link.connections.get(workerId)?.hello.capabilities.includes(THREAD_WORKTREE_SWITCH_CAPABILITY))
    throw new InvalidError("This worker can’t prepare the planning worktree. Update the worker and try again.");

  // Prepare the isolated checkout outside the transaction. Record the turn and the plan together
  // after rechecking placement. A concurrent replay can only reuse a planner-created thread.
  const created = await createThreadWithAgentTurn(core, request, {
    automated: { research: { role: "planner" } },
    authorizeAndReplay,
    initialTurn: async (thread) => {
      await coreRun(core, (store) =>
        store.enqueueTurn({
          threadId: thread.id,
          userId: options.userId,
          text,
          clientRequestId: requestId,
          model,
          effort: selection.effort,
          permissionMode: "ASK",
        }),
      );
    },
    record: (thread) =>
      savePlan(core, id, thread.id, { ...binding, cwd: thread.cwd, worktreeId: thread.worktree?.id ?? "" }),
  });

  if (!validId(created)) throw unavailable();

  return created;
}

async function proposal(core: GatewayCore, id: string, threadId: string): Promise<ResearchPlanReply> {
  const { actions, options } = core[coreState];
  const plan = await findPlan(core, { id });

  if (!plan || plan.threadId !== threadId) throw unavailable();
  const { saved } = plan;
  const reply = await actions.run(researchReply(options.userId, threadId, saved.requestId));

  // A rejected CreateThread leaves the first turn queued because the provider never received it.
  if (reply.status === "running" || (reply.status === "queued" && !plan.creationFailed) || reply.status === "waiting")
    return { status: "running", threadId, message: "" };

  if (reply.status !== "completed")
    return { status: "failed", threadId, message: "The agent didn’t finish. Open the planning thread to check." };
  await checkThread(core, threadId, saved, saved.input.config);

  return plannerReply(threadId, saved.input.config, reply.text);
}

export async function researchPlanner(
  core: GatewayCore,
  action: string,
  id: string,
  json: string,
): Promise<ResearchPlanReply> {
  if (!validId(id) || Buffer.byteLength(json) > 80 * 1024) throw new InvalidError("Check the draft and try again.");

  if (action === "proposal") return proposal(core, id, read(parseSelection, json).threadId);

  if (action !== "plan") throw new InvalidError("Choose a research action.");

  try {
    return { status: "running", threadId: await sendPlan(core, id, planInput(json)), message: "" };
  } catch (error) {
    if (error instanceof WorkerQueryError || error instanceof BusRefusal)
      throw new InvalidError("Canopy couldn’t prepare the planning worktree. Check your project and try again.");

    if (error instanceof InvalidError && /[{}[\]]|\bjson\b/i.test(error.message))
      throw new InvalidError("Canopy couldn’t send the message. Check the worker and model settings.");
    throw error;
  }
}
