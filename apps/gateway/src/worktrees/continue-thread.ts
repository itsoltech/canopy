import { rowLock } from "../store/storage-sql.ts";
import { advisoryLock } from "../sql-values.ts";
import { storedAdvisor } from "../store/thread-advisor.ts";
import { create } from "@bufbuild/protobuf";
import { AdvisorConfigSchema, PermissionMode, ui } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { coreCheckModel } from "../core/core-models.ts";
import { requireThreadModule } from "../core/thread-module-runtime.ts";
import { coreCheckProvider, coreStartThread } from "../core/core-threads.ts";
import { coreUiThread } from "../core/core-titles.ts";
import type { GatewayCore } from "../core/core.ts";
import { SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "../store/thread-sandbox.ts";
import type { ThreadRow } from "../store/rows.ts";
import { ownWorkspace } from "./core-worktrees.ts";
import { removedWorktreeHandoff } from "./continuation-handoff.ts";
import {
  createContinuationWorktree,
  liveContinuationWorktree,
  registeredContinuationWorktree,
  type ContinuationWorktree,
} from "./continuation-worktree.ts";
import { preservedThreadAgentRole, threadAgentToolPolicy } from "../store/thread-agent-role.ts";
import { assertProjectAgentToolPolicy } from "../core/thread-project-agent-roles.ts";

const flights = new WeakMap<GatewayCore, Map<string, Promise<ui.Thread>>>();

/**
 * A removed checkout never changes location: continuation creates a separate main thread and session.
 * Git runs on the worker between two short transactions, never while one holds the database.
 */
export async function continueThreadInWorktree(
  core: GatewayCore,
  input: ui.ContinueThreadInWorktreeRequest,
): Promise<ui.Thread> {
  if (!input.clientRequestId.trim()) throw new InvalidError("A request id is required to continue this thread");

  if (!input.baseRef.trim()) throw new InvalidError("Choose a branch or commit for the new worktree");
  // Separate this operation's receipts from ordinary new-thread creation, binding retries to their source.
  const requestId = `worktree-continuation:${input.threadId}:${input.clientRequestId}`;
  const active = flights.get(core) ?? new Map<string, Promise<ui.Thread>>();
  flights.set(core, active);
  const running = active.get(requestId);

  // A simultaneous retry shares the attempt in flight instead of preparing Git again.
  if (running) return running;
  const result = continueOnce(core, input, requestId).finally(() => active.delete(requestId));
  active.set(requestId, result);

  return result;
}

async function continueOnce(core: GatewayCore, input: ui.ContinueThreadInWorktreeRequest, requestId: string) {
  const { actions } = core[coreState];

  const planned = await actions.transaction(async () => {
    const source = await lockedSource(core, input.threadId, requestId);
    const previous = await coreRun(core, (s) => s.threadByCreation(source.owner_user_id, requestId));

    // Its CreateThread command was committed with the seed and is already recoverable by the outbox.
    if (previous) return { thread: coreUiThread(core, previous) };
    const request = continuationRequest(core, source, input.baseRef, requestId);
    await checkRequest(core, source, request);

    return { request, registered: await registeredContinuationWorktree(core, source, requestId) };
  });

  if ("thread" in planned) return planned.thread;
  const { request, registered } = planned;
  // The worker's Git query runs outside any transaction. A retry after a later failure reuses its registration.
  const prepared = registered ?? (await createContinuationWorktree(core, request, requestId));

  return actions.transaction(async () => {
    const source = await lockedSource(core, input.threadId, requestId);
    const previous = await coreRun(core, (s) => s.threadByCreation(source.owner_user_id, requestId));

    if (previous) return coreUiThread(core, previous);
    await checkRequest(core, source, request);
    await liveContinuationWorktree(core, source, prepared);

    return startContinuation(core, source, request, prepared);
  });
}

/** Admission for both transactions: the source is locked and still a removed managed worktree's thread. */
async function lockedSource(core: GatewayCore, threadId: string, requestId: string): Promise<ThreadRow> {
  const owner = core[coreState].options.userId;
  await requireThreadModule(core);
  await core[coreState].actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* advisoryLock(sql, `${owner}:${requestId}`, 9236);
      yield* sql`SELECT id FROM threads WHERE id=${threadId.toLowerCase()} AND owner_user_id=${owner} ${rowLock(sql, sql`FOR UPDATE`)}`;
    }),
  );
  const source = await coreRun(core, (s) => s.thread(threadId));

  if (source.owner_user_id !== owner || source.deleted_at) throw new InvalidError("Thread not found");
  await checkSource(core, source);

  return source;
}

function continuationRequest(core: GatewayCore, source: ThreadRow, baseRef: string, requestId: string) {
  const original = coreUiThread(core, source);

  const reduced = supportsThreadPermission(original.provider, PermissionMode.FULL_AUTO)
    ? PermissionMode.FULL_AUTO
    : PermissionMode.ASK;

  return create(ui.CreateThreadRequestSchema, {
    projectId: source.project_id,
    workspaceId: source.workspace_id ?? "",
    provider: original.provider,
    providerProfileId: original.providerProfileId,
    model: source.settings.model ?? "",
    effort: source.settings.effort ?? "",
    serviceTier: source.settings.serviceTier ?? "",
    advisor: storedAdvisor(source.settings.advisor) ?? create(AdvisorConfigSchema),
    instructions: source.settings.instructions ?? "",
    agentRole: source.settings.agentRole ?? "",
    permissionMode: original.permissionMode === PermissionMode.FULL_ACCESS ? reduced : original.permissionMode,
    title: `${source.title} (continued)`.slice(0, 200),
    workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
    baseRef,
    clientRequestId: requestId,
  });
}

async function checkRequest(core: GatewayCore, source: ThreadRow, request: ui.CreateThreadRequest) {
  await coreCheckProvider(core, request);
  assertProjectAgentToolPolicy(core, source.worker_id, request.provider, threadAgentToolPolicy(source));
  await coreCheckModel(
    core,
    {
      workspaceId: request.workspaceId,
      provider: request.provider,
      profileId: request.providerProfileId,
    },
    request.model,
    request.effort,
    request.serviceTier,
  );
}

async function startContinuation(
  core: GatewayCore,
  source: ThreadRow,
  request: ui.CreateThreadRequest,
  worktree: ContinuationWorktree,
) {
  const handoff = await removedWorktreeHandoff(core, source);
  const placed = create(ui.CreateThreadRequestSchema, { ...request, worktreeId: worktree.id, cwd: worktree.path });

  const row = await coreRun(core, (s) =>
    s.createThread(
      source.owner_user_id,
      placed,
      undefined,
      source.memory_audience ? { memoryAudience: source.memory_audience } : undefined,
      handoff,
      undefined,
      undefined,
      undefined,
      preservedThreadAgentRole(source),
    ),
  );

  // Settings and outbox are committed together. No provider fork or model turn is requested.
  await coreStartThread(core, row);

  return coreUiThread(core, row);
}

async function checkSource(core: GatewayCore, source: ThreadRow): Promise<void> {
  if (threadSandbox(source)) throw new InvalidError(SANDBOX_DERIVATION_UNAVAILABLE);

  if (source.runtime !== "worker" || !source.worktree_id || !source.workspace_id || !source.worker_id)
    throw new InvalidError("This thread has no removed managed worktree");

  const worktrees = await core[coreState].actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql<{ id: string }>`SELECT id FROM worktrees
        WHERE id=${source.worktree_id} AND owner_user_id=${source.owner_user_id}
          AND project_id=${source.project_id} AND workspace_id=${source.workspace_id}
          AND worker_id=${source.worker_id} AND NOT external
          AND EXISTS (SELECT 1 FROM project_workspaces pw WHERE pw.id=workspace_id AND pw.archived_at IS NULL)
          AND removed_at IS NOT NULL AND removal_token IS NULL ${rowLock(sql, sql`FOR SHARE`)}`;
    }),
  );

  if (!worktrees.length) throw new InvalidError("Only a removed managed worktree can be continued in a new worktree");
  const { project, workspace } = await ownWorkspace(core, source.workspace_id);

  if (project.id !== source.project_id || workspace.workerId !== source.worker_id)
    throw new InvalidError("The original workspace is no longer available");
}
