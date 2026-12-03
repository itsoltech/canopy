import { lockThreadCreationRequest } from "../store/thread-create.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { MentionKind, ui, type SandboxProfileBinding } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { corePrepareWorkspace, resolveWorkspaceMode, type PreparedWorkspace } from "../worktrees/core-worktrees.ts";
import { coreNameBranchLater } from "../worktrees/branch-naming.ts";
import { discardAgentWorktree, prepareAgentWorkspace } from "../worktrees/agent-start-worktree.ts";
import { DRAFT_SANDBOX_RESELECT, SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "../store/thread-sandbox.ts";
import type { AutomatedAccess } from "../store/automated-permissions.ts";
import { harnessOf, turnEffort, type ThreadRow } from "../store/index.ts";
import { coreBroadcastTurn, coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreCheckProvider, coreForkRequest, coreStartThread } from "./core-threads.ts";
import { coreAutoTitle, coreUiThread } from "./core-titles.ts";
import { prepareInitialMessage, checkCreationInput, type InitialMessage } from "./thread-creation-input.ts";
import { coreComposeInput } from "./core-mentions.ts";
import { coreCheckModel, coreProfileModels } from "./core-models.ts";
import { coreGoals } from "./core-goals.ts";
import { SANDBOX_GOAL_UNAVAILABLE, SANDBOX_SHELL_UNAVAILABLE } from "./thread-sandbox.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";
import type { GatewayCore } from "./core.ts";
import { isPlatformCommand } from "./mentions.ts";
import type { CreationProgress } from "./thread-progress.ts";
import { checkAdvisorPlacement } from "./thread-advisor.ts";
import { inheritThreadServiceTier } from "./thread-service-tier.ts";
import { titleContext } from "./thread-titles.ts";
import {
  hasProjectRoleMention,
  prepareCreationAgentRole,
  requireProjectAgentRoles,
} from "./thread-project-agent-roles.ts";
import {
  canDelegateWithAgentRole,
  FORK_ROLE_UNAVAILABLE,
  type ThreadAgentRoleSnapshot,
} from "../store/thread-agent-role.ts";
import {
  failWorktreePreparation,
  finishWorktreePlacement,
  reserveWorktreeThread,
  singleCreation,
} from "./worktree-preparation.ts";

interface RemoteParent {
  ref: string;
  kind: string;
  instructions: string;
  interactions: string;
  permissionModeNote?: string;
}

interface CreationOptions {
  remoteParent: RemoteParent | undefined;
  ownerInput: boolean;
  automated: AutomatedAccess | undefined;
  progress: CreationProgress | undefined;
  initialTurn?: (row: ThreadRow) => Promise<void>;
  handoff?: string;
  agentCall?: boolean;
  beforeCommit?: () => Promise<void>;
}

async function completedCreation(core: GatewayCore, input: ui.CreateThreadRequest) {
  const previous = await coreRun(core, (s) =>
    s.threadByCreation(core[coreState].options.userId, input.clientRequestId),
  );

  if (!previous) return;

  const binding = threadSandbox(previous);

  if (input.sandboxProfileDigest && input.sandboxProfileDigest !== binding?.digest)
    throw new InvalidError(DRAFT_SANDBOX_RESELECT);

  if (input.sandboxProfileId && input.sandboxProfileId !== binding?.profile?.id)
    throw new InvalidError("This request already created a thread with a different sandbox selection.");

  if (!(input.fork || input.forkAtTurnId) && input.agentRole !== (previous.settings.agentRole ?? ""))
    throw new InvalidError("This request already created a thread with a different agent role.");

  if (previous.preparation_fingerprint)
    throw new InvalidError(previous.status_detail ?? "This thread is still being prepared.");

  const ready =
    (!input.initialMessage && !input.initialAttachmentIds.length && !input.initialQuotes.length) ||
    (await coreRun(core, (s) => s.turnByClientRequest(previous.id, input.clientRequestId))) ||
    (input.initialMentions.some(isPlatformCommand) && (await coreGoals(core, (s) => s.latest(previous.id))));

  if (!ready) return;

  if (previous.status === "creating") await coreStartThread(core, previous);

  return coreUiThread(core, previous);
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

async function annotateRemoteParent(core: GatewayCore, row: ThreadRow, parent: RemoteParent) {
  await core[coreState].actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE threads SET remote_parent_ref=${parent.ref},remote_parent_kind=${parent.kind},interaction_route=${parent.interactions},settings=${isSqlite(sql) ? sql`json_set(settings,'$.instructions',${parent.instructions})` : sql`settings || ${JSON.stringify({ instructions: parent.instructions })}::jsonb`} WHERE id=${row.id}`;
    }),
  );
  row.remote_parent_ref = parent.ref;
  row.remote_parent_kind = parent.kind;
  row.interaction_route = parent.interactions === "human" ? "human" : "parent";
  row.settings.instructions = parent.instructions;
}

async function startPreparedThread(
  core: GatewayCore,
  prepared: PreparedWorkspace,
  message: InitialMessage,
  options: CreationOptions,
  pending?: ThreadRow,
  sandboxProfile?: SandboxProfileBinding,
  role?: ThreadAgentRoleSnapshot,
) {
  const { request } = prepared;

  const {
    actions,
    options: { userId },
  } = core[coreState];

  const commit = async () => {
    await options.beforeCommit?.();
    await requireThreadModule(core);

    if (role || hasProjectRoleMention(message?.mentions)) await requireProjectAgentRoles(core, request.projectId);

    const humanAuthored =
      options.ownerInput && !options.automated && !message?.shell && !!request.initialMessage.trim();

    const row = pending
      ? await finishWorktreePlacement(core, pending, request)
      : await coreRun(core, (s) =>
          s.createThread(
            userId,
            message || options.initialTurn ? { ...request, initialMessage: "" } : request,
            undefined,
            options.automated,
            options.handoff,
            undefined,
            humanAuthored,
            sandboxProfile,
            role,
          ),
        );

    if (options.remoteParent) await annotateRemoteParent(core, row, options.remoteParent);

    if (options.initialTurn) await options.initialTurn(row);
    else if (message?.goal === undefined && (message || (pending && request.initialMessage.trim()))) {
      const input =
        message &&
        (message.shell ??
          coreComposeInput(
            core,
            harnessOf(request.provider)!,
            request.initialMessage,
            message.mentions,
            message.files?.input(row.id, request.initialMessage, message.mentions),
            message.quotes,
          ));

      const turn = await coreRun(core, (s) =>
        s.enqueueTurn({
          threadId: row.id,
          text: request.initialMessage,
          userId,
          clientRequestId: request.clientRequestId,
          ...(humanAuthored
            ? {
                input: {
                  ...input,
                  text: input?.text ?? request.initialMessage,
                  message: request.initialMessage,
                  humanAuthored,
                },
              }
            : input && { input }),
        }),
      );

      if (pending) actions.defer(() => coreBroadcastTurn(core, row.id, turn.id));
    }

    await coreStartThread(core, row);

    if (message?.goal !== undefined)
      await core.setGoal(create(ui.SetGoalRequestSchema, { threadId: row.id, action: "set", objective: message.goal }));

    return row;
  };

  const row = await actions.transaction(commit);

  if (prepared.nameLater) {
    const { worktree } = prepared.nameLater;
    const name = () => coreNameBranchLater(core, row, request.initialMessage, worktree);

    if (!actions.defer(name)) name();
  }

  if (message?.goal === undefined && (message || request.initialMessage.trim()))
    coreAutoTitle(
      core,
      row.id,
      titleContext({
        text: request.initialMessage,
        mentions: message?.mentions,
        attachments: message?.files?.input(row.id, request.initialMessage).attachments,
      }),
    );

  return coreUiThread(core, row);
}

function validateCreation(input: ui.CreateThreadRequest, options: CreationOptions) {
  if (input.sandboxProfileId && (!options.ownerInput || options.automated || options.remoteParent))
    throw new InvalidError("Only the owner can select a sandbox profile.");

  if (input.sandboxProfileDigest && !input.sandboxProfileId) throw new InvalidError(DRAFT_SANDBOX_RESELECT);

  if (input.agentRole && (input.fork || input.forkAtTurnId)) throw new InvalidError(FORK_ROLE_UNAVAILABLE);

  if (input.agentRole && (!options.ownerInput || options.automated || options.remoteParent))
    throw new InvalidError("Choose a project role when starting a thread in Canopy.");
}

async function createOnce(
  core: GatewayCore,
  input: ui.CreateThreadRequest,
  options: CreationOptions,
  fingerprint?: string,
) {
  const { progress } = options;

  validateCreation(input, options);
  progress?.("check_workspace", "running");
  const previous = await completedCreation(core, input);

  if (previous) {
    progress?.("check_workspace", "completed");
    progress?.("fetch_remote", "skipped", "Thread already created.");
    progress?.("create_worktree", "skipped", "Thread already created.");
    progress?.("prepare_message", "skipped", "Thread already created.");

    return previous;
  }

  return withPreparedThread(core, input, options, (start) => start(), fingerprint);
}

async function withPreparedThread<T>(
  core: GatewayCore,
  input: ui.CreateThreadRequest,
  options: CreationOptions,
  accept: (start: () => Promise<ui.Thread>) => Promise<T>,
  fingerprint?: string,
) {
  const { progress } = options;
  const scoped = await checkPlacement(core, input, options.automated);

  if (scoped.agentRole || hasProjectRoleMention(scoped.initialMentions))
    await requireProjectAgentRoles(core, scoped.projectId);

  const { request: asked, role } = await resolveCreationRole(core, scoped, options.automated);
  const sandbox = await checkCreationInput(core, asked);

  const pending =
    fingerprint && asked.workspaceMode === ui.WorkspaceMode.NEW_WORKTREE
      ? await reserveWorktreeThread(core, asked, fingerprint, sandbox, role)
      : undefined;

  let discard: (() => Promise<void>) | undefined;

  try {
    const prepared =
      options.agentCall && asked.workspaceMode === ui.WorkspaceMode.NEW_WORKTREE
        ? await prepareAgentWorkspace(core, asked, !options.remoteParent)
        : await corePrepareWorkspace(core, asked, progress);

    const worktree = prepared.createdWorktree;

    if (options.agentCall && worktree) discard = () => discardAgentWorktree(core, worktree);

    progress?.("check_workspace", "completed");

    if (prepared.request.workspaceMode !== ui.WorkspaceMode.NEW_WORKTREE) {
      progress?.("fetch_remote", "skipped");
      progress?.("create_worktree", "skipped");
    }

    progress?.("prepare_message", "running");
    const message = await prepareInitialMessage(core, prepared.request, options.ownerInput);

    if (
      role &&
      message?.mentions.some((mention) => mention.kind === MentionKind.AGENT_ROLE) &&
      !canDelegateWithAgentRole(role)
    )
      throw new InvalidError("This agent role cannot delegate to other project roles.");

    if (sandbox && message?.shell) throw new InvalidError(SANDBOX_SHELL_UNAVAILABLE);

    if (sandbox && message?.goal !== undefined) throw new InvalidError(SANDBOX_GOAL_UNAVAILABLE);
    progress?.("prepare_message", "completed");
    progress?.("start_thread", "running");

    let started = false;

    const result = await accept(async () => {
      const thread = await startPreparedThread(core, prepared, message, options, pending, sandbox, role);
      started = true;

      return thread;
    });

    if (started) discard = undefined;

    return result;
  } catch (error) {
    if (pending) await failWorktreePreparation(core, pending, error);
    throw error;
  } finally {
    await discard?.();
  }
}

export function coreCreateThread(
  this: GatewayCore,
  input: ui.CreateThreadRequest,
  remoteParent?: RemoteParent,
  ownerInput = false,
  automated: AutomatedAccess | undefined = remoteParent
    ? { permissionModeNote: remoteParent.permissionModeNote ?? "", subagent: remoteParent.kind === "thread" }
    : undefined,
  progress?: CreationProgress,
): Promise<ui.Thread> {
  const options = { remoteParent, ownerInput, automated, progress };

  if (ownerInput && !automated && input.clientRequestId && !input.parentThreadId && !input.forkAtTurnId)
    return singleCreation(
      this,
      input,
      (fingerprint) => createOnce(this, input, options, fingerprint),
      () => progress?.("start_thread", "running"),
    );

  return createOnce(this, input, options);
}

export async function createThreadWithAgentTurn(
  core: GatewayCore,
  input: ui.CreateThreadRequest,
  call: {
    automated: AutomatedAccess;
    remoteParent?: RemoteParent;
    initialTurn?: (row: ThreadRow) => Promise<void>;
    authorizeAndReplay: () => Promise<JsonValue | undefined>;
    record: (thread: ui.Thread) => Promise<JsonValue>;
  },
): Promise<JsonValue> {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  const options: CreationOptions = {
    agentCall: true,
    ownerInput: false,
    remoteParent: call.remoteParent,
    progress: undefined,
    automated: call.automated,
    ...(call.initialTurn && { initialTurn: call.initialTurn }),
  };

  validateCreation(input, options);

  const check = async () => {
    const previous = await call.authorizeAndReplay();

    if (previous !== undefined) return previous;

    const claimed = await actions.run(
      SqlClient.SqlClient.use((sql) => lockThreadCreationRequest(sql, userId, input.clientRequestId)),
    );

    if (claimed) throw new InvalidError("This request already belongs to another thread.");

    return undefined;
  };

  const previous = await actions.transaction(check);

  if (previous !== undefined) return previous;

  return withPreparedThread(core, input, options, (start) =>
    actions.transaction(async () => {
      const saved = await check();

      return saved !== undefined ? saved : call.record(await start());
    }),
  );
}

export function createThreadWithHandoff(
  core: GatewayCore,
  input: ui.CreateThreadRequest,
  handoff: string,
  beforeCommit?: () => Promise<void>,
) {
  return createOnce(core, input, {
    remoteParent: undefined,
    ownerInput: false,
    automated: undefined,
    progress: undefined,
    handoff,
    ...(beforeCommit && { beforeCommit }),
  });
}
