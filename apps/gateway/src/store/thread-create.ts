import { checkCheckoutAvailable } from "./checkout-commands.ts";
import { jsonRows } from "../sql-values.ts";
import { turnRows } from "./turn-record.ts";
import { turnLocalProfile } from "./thread-placement-query.ts";
import { turnVisible } from "./thread-history-sql.ts";
import { forkChain } from "./range-seed.ts";
import { isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { requireAcpInstance } from "./acp-instances.ts";
import { permissionGuidance, sessionForkProblem, supportsThreadPermission } from "@canopy/domain/harnesses";
import { creationAdvisor } from "./thread-advisor.ts";
import { toJson, type JsonValue } from "@bufbuild/protobuf";
import { Provider, SandboxProfileBindingSchema, ui, type SandboxProfileBinding } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, one } from "./errors.ts";
import { isAbsolutePath, isWithinWorkspace, normalizePath, pathStyle, scratchCwd } from "./paths.ts";
import { harnessOf } from "./instance-config.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";
import { permissionModeName, permissionModeOf } from "./ui-mappers.ts";
import type { ThreadStore } from "./threads-store.ts";
import type { WorktreeStore } from "./worktrees.ts";
import { automatedPermission, recordAutomation, type AutomatedAccess } from "./automated-permissions.ts";
import { busPermissionMode } from "./agent-bus-types.ts";
import { DRAFT_SANDBOX_RESELECT, SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "./thread-sandbox.ts";
import { FORK_ROLE_UNAVAILABLE, preservedThreadAgentRole, type ThreadAgentRoleSnapshot } from "./thread-agent-role.ts";
import { recordCreatedThread } from "./owner-activity.ts";
import { withPlayfulHint } from "./playful-prompt.ts";

const creationAccess = (
  sql: SqlClient.SqlClient,
  owner: string,
  worker: string,
  request: ui.CreateThreadRequest,
  automated?: AutomatedAccess,
) =>
  automated
    ? automatedPermission(
        sql,
        owner,
        worker,
        busPermissionMode(permissionModeName(request.permissionMode)),
        automated.permissionModeNote,
      )
    : Effect.succeed({ permissionMode: permissionModeName(request.permissionMode) || "ASK" });

/**
 * The turn a fork starts after (CreateThreadRequest.fork_at_turn_id): in the visible history of the thread
 * forked from (its own turns or those it inherits, up to its fork point), ended, and with a fork point at
 * the provider. A turn without one (it ended before the provider started it) cannot be forked at: the
 * adapters would copy the whole history instead.
 */
export const forkPoint = (
  sql: SqlClient.SqlClient,
  ownerUserId: string,
  request: ui.CreateThreadRequest,
  validateProfile = false,
) =>
  Effect.gen(function* () {
    const from = request.forkThreadId || request.parentThreadId;

    if (!from) return yield* Effect.fail(new Invalid("fork_at_turn_id needs the thread to fork from (fork_thread_id)"));

    if (request.parentThreadId && !request.fork)
      return yield* Effect.fail(new Invalid("fork_at_turn_id with a parent needs fork"));

    const rows = yield* sql<
      TurnRow &
        Pick<ThreadRow, "provider" | "provider_thread_id" | "settings"> & { switched: boolean; fork_profile: string }
    >`
              SELECT u.*, coalesce(u.provider,s.provider) AS provider, coalesce(u.provider_session_id,s.provider_thread_id) AS provider_thread_id, s.settings,
                EXISTS(SELECT 1 FROM thread_provider_switches x WHERE x.thread_id IN (s.id,f.id) AND x.state='completed') AS switched,
                ${turnLocalProfile(sql, sql`u`, sql`f.worker_id`)} AS fork_profile FROM turns u
                JOIN (${forkChain(sql, from)}) c ON c.thread_id = u.thread_id
                JOIN threads s ON s.id = u.thread_id
                JOIN threads f ON f.id = ${from}
               WHERE u.id = ${request.forkAtTurnId} AND f.owner_user_id = ${ownerUserId}
                 AND (c.upto_seq IS NULL OR u.last_seq <= c.upto_seq)
                 AND s.owner_user_id=f.owner_user_id AND ${turnVisible(sql, sql`u.id`, sql`coalesce(c.upto_seq,f.last_seq)`)} ${rowLock(sql, sql`FOR SHARE OF s`)}`.pipe(
      turnRows(sql),
      Effect.map(jsonRows(sql, "settings")),
    );

    const point = rows[0];

    if (!point) return yield* Effect.fail(new Invalid("the turn is not in this thread's history"));

    if (threadSandbox(point)) return yield* Effect.fail(new Invalid(SANDBOX_DERIVATION_UNAVAILABLE));

    const forkProblem = sessionForkProblem(point.provider);

    if (forkProblem) return yield* Effect.fail(new Invalid(forkProblem));

    if (!["completed", "failed", "interrupted"].includes(point.status)) {
      return yield* Effect.fail(
        new Invalid(`turn ${point.ordinal} is ${point.status}: a fork starts after an ended turn`),
      );
    }

    if (!point.provider_turn_ref || !point.provider_thread_id || (point.switched && !point.provider_session_id)) {
      return yield* Effect.fail(
        new Invalid(
          `turn ${point.ordinal} never reached ${point.provider === "claude" ? "Claude" : "Codex"}, so there is no point to fork at; fork from an earlier turn`,
        ),
      );
    }

    if (!point.fork_profile)
      return yield* Effect.fail(
        new Invalid("This worker does not have the recorded session and profile for this turn."),
      );

    if (validateProfile && point.switched && point.fork_profile !== (request.providerProfileId || "native"))
      return yield* Effect.fail(new Invalid("Choose the provider profile used for this turn."));

    return point;
  });

/** A fork can select an ancestor turn while copying its named source's instructions and placement. */
function creationAudience(
  sql: SqlClient.SqlClient,
  owner: string,
  parentId: string,
  sourceId: string | null,
  request: ui.CreateThreadRequest,
  automated?: AutomatedAccess,
) {
  return Effect.gen(function* () {
    const ids = [parentId, sourceId, request.forkAtTurnId && request.forkThreadId].filter((id): id is string => !!id);

    const histories = ids.length
      ? yield* sql<{
          memory_audience: string;
        }>`SELECT memory_audience FROM threads WHERE owner_user_id=${owner} AND id IN (${uuidSet(sql, ids)})`
      : [];

    const audience = automated?.memoryAudience ?? histories[0]?.memory_audience ?? "";

    if (histories.some((row) => row.memory_audience !== audience))
      return yield* Effect.fail(new Invalid("Choose a thread from this conversation."));

    return audience;
  });
}

const creationWorkspace = (sql: SqlClient.SqlClient, ownerUserId: string, request: ui.CreateThreadRequest) =>
  Effect.flatMap(
    sql<{
      id: string;
      project_id: string;
      worker_id: string;
      root_path: string;
      os: string;
      project_kind: string;
    }>`
          SELECT pw.id, pw.project_id, pw.worker_id, pw.root_path, w.os, p.kind AS project_kind
            FROM project_workspaces pw JOIN workers w ON w.id = pw.worker_id JOIN projects p ON p.id = pw.project_id
           WHERE pw.id = ${request.workspaceId} AND pw.project_id = ${request.projectId}
             AND p.owner_user_id = ${ownerUserId} AND p.archived_at IS NULL
             AND (w.owner_user_id IS NULL OR w.owner_user_id = ${ownerUserId})
             AND w.archived_at IS NULL AND w.revoked_at IS NULL
             AND (pw.archived_at IS NULL OR ${request.parentThreadId !== "" || request.forkAtTurnId !== ""})
           ${rowLock(sql, sql`FOR SHARE OF p`)}`,
    (rows) =>
      one(rows, "workspace").pipe(
        Effect.tap((workspace) =>
          request.provider === Provider.ACP
            ? requireAcpInstance(sql, ownerUserId, workspace.worker_id, request.providerProfileId)
            : Effect.void,
        ),
      ),
  );

/** Called under the creation transaction before admitting a new owner-scoped request ID. */
export function lockThreadCreationRequest(sql: SqlClient.SqlClient, owner: string, id: string) {
  return Effect.gen(function* () {
    if (!id) return;

    if (!isSqlite(sql)) yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${owner}:${id}`}, 9236))`;

    return (yield* sql<{ id: string }>`SELECT id FROM threads
      WHERE owner_user_id=${owner} AND creation_request_id=${id}`)[0];
  });
}

function replayCreation(
  sql: SqlClient.SqlClient,
  ownerUserId: string,
  request: ui.CreateThreadRequest,
  readThread: ThreadStore["thread"],
) {
  return Effect.gen(function* () {
    const previous = yield* lockThreadCreationRequest(sql, ownerUserId, request.clientRequestId);

    if (!previous) return;
    const existing = yield* readThread(previous.id);
    const binding = threadSandbox(existing);

    if (request.sandboxProfileDigest && request.sandboxProfileDigest !== binding?.digest)
      return yield* Effect.fail(new Invalid(DRAFT_SANDBOX_RESELECT));

    if (request.sandboxProfileId && request.sandboxProfileId !== binding?.profile?.id)
      return yield* Effect.fail(
        new Invalid("This request already created a thread with a different sandbox selection."),
      );

    if (!(request.fork || request.forkAtTurnId) && request.agentRole !== (existing.settings.agentRole ?? ""))
      return yield* Effect.fail(new Invalid("This request already created a thread with a different agent role."));

    return existing;
  });
}

/** Pin inherited placement and policy while the fork or side thread is being created. */
function lockCreationSources(sql: SqlClient.SqlClient, ownerUserId: string, request: ui.CreateThreadRequest) {
  return Effect.gen(function* () {
    const sourceIds = [request.parentThreadId, request.forkThreadId].filter(Boolean);

    if (!sourceIds.length) return;

    const sourcePolicies = yield* sql<Pick<ThreadRow, "settings" | "cwd" | "worktree_id" | "id">>`
      SELECT settings,cwd,worktree_id,id FROM threads WHERE id IN (${uuidSet(sql, sourceIds)}) AND owner_user_id=${ownerUserId}
      ORDER BY id ${rowLock(sql, sql`FOR SHARE`)}`.pipe(Effect.map(jsonRows(sql, "settings")));

    if (sourcePolicies.some((row) => row.settings.browserOnly))
      return yield* Effect.fail(new Invalid("Browser-only sessions cannot be copied or used as a parent."));

    if (sourcePolicies.some(threadSandbox)) return yield* Effect.fail(new Invalid(SANDBOX_DERIVATION_UNAVAILABLE));

    return !request.parentThreadId && request.forkAtTurnId
      ? sourcePolicies.find((row) => row.id === request.forkThreadId.toLowerCase())
      : undefined;
  });
}

function creationFork(
  sql: SqlClient.SqlClient,
  ownerUserId: string,
  request: ui.CreateThreadRequest,
  provider: string,
  parent: ThreadRow | undefined,
  source: Pick<ThreadRow, "settings"> | undefined,
) {
  return Effect.gen(function* () {
    if ((request.fork || request.forkAtTurnId) && request.agentRole)
      return yield* Effect.fail(new Invalid(FORK_ROLE_UNAVAILABLE));

    const role = request.fork || request.forkAtTurnId ? preservedThreadAgentRole(source ?? parent) : undefined;

    if (
      role &&
      parent &&
      !request.forkAtTurnId &&
      (request.providerProfileId || "native") !== (parent.provider_profile_id || "native")
    )
      return yield* Effect.fail(new Invalid("A native fork of a project role must keep the source provider profile."));

    if (!request.forkAtTurnId)
      return { forkSource: request.fork ? (parent?.id ?? null) : null, forkAfterTurn: null, role };

    const point = yield* forkPoint(sql, ownerUserId, request, true);

    if (JSON.stringify(preservedThreadAgentRole(point)) !== JSON.stringify(role))
      return yield* Effect.fail(new Invalid(FORK_ROLE_UNAVAILABLE));

    if (point.provider !== provider)
      return yield* Effect.fail(new Invalid(`a fork keeps its source's provider (${point.provider})`));

    if (parent && point.thread_id !== parent.id)
      return yield* Effect.fail(new Invalid("a side thread forks at a turn of its parent"));

    return { forkSource: point.thread_id, forkAfterTurn: point.id, role };
  });
}

function creationParent(
  readThread: ThreadStore["thread"],
  request: ui.CreateThreadRequest,
  ownerUserId: string,
  workspaceId: string,
  provider: string,
) {
  return Effect.gen(function* () {
    const parent = request.parentThreadId ? yield* readThread(request.parentThreadId) : undefined;

    if (parent && parent.owner_user_id !== ownerUserId)
      return yield* Effect.fail(new Invalid("parent thread not found"));

    const forkProblem = parent && request.fork && !request.forkAtTurnId && sessionForkProblem(parent.provider);

    if (forkProblem) return yield* Effect.fail(new Invalid(forkProblem));

    if (parent?.archived_at) return yield* Effect.fail(new Invalid("parent thread is archived"));

    if (parent && parent.workspace_id !== workspaceId)
      return yield* Effect.fail(new Invalid("a side thread runs in its parent's workspace"));

    if (parent && request.fork && !request.forkAtTurnId && parent.provider !== provider)
      return yield* Effect.fail(new Invalid(`a fork keeps its parent's provider (${parent.provider})`));

    return parent;
  });
}

export function threadCreation(
  sql: SqlClient.SqlClient,
  self: () => Pick<ThreadStore, "thread"> & Pick<WorktreeStore, "ownWorktree">,
): Pick<ThreadStore, "createThread"> {
  return {
    createThread: (
      ownerInput,
      request,
      moved,
      automated,
      handoff,
      preparationFingerprint,
      humanInitialInput,
      sandboxProfile,
      agentRole,
      creationSource,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const ownerUserId = ownerInput.toLowerCase();

          if (request.agentRole && request.agentRole !== agentRole?.agentRole)
            return yield* Effect.fail(new Invalid("Choose an available role from this project."));

          const previous = yield* replayCreation(sql, ownerUserId, request, self().thread);

          if (previous) return previous;
          const workspace = yield* creationWorkspace(sql, ownerUserId, request);
          const provider = harnessOf(request.provider);

          if (!provider) return yield* Effect.fail(new Invalid("unknown provider"));

          const id = moved?.id.toLowerCase() ?? Bun.randomUUIDv7();
          const forkPlacement = yield* lockCreationSources(sql, ownerUserId, request);

          if (request.sandboxProfileDigest && request.sandboxProfileDigest !== sandboxProfile?.digest)
            return yield* Effect.fail(new Invalid(DRAFT_SANDBOX_RESELECT));

          if (request.sandboxProfileId && (!sandboxProfile || request.sandboxProfileId !== sandboxProfile.profile?.id))
            return yield* Effect.fail(new Invalid("Choose an available sandbox profile."));

          const parent = yield* creationParent(self().thread, request, ownerUserId, workspace.id, provider);

          // Fork source and point: the parent's latest completed turn (pinned by the database), or a chosen turn.
          const {
            forkSource,
            forkAfterTurn,
            role: forkRole,
          } = yield* creationFork(sql, ownerUserId, request, provider, parent, forkPlacement);

          // A thread may start below the workspace root, never outside it (paths follow the worker's OS).
          const style = pathStyle(workspace.os, workspace.root_path);

          const inherited =
            (parent && (!request.workspaceMode || request.workspaceMode === ui.WorkspaceMode.INHERIT_PARENT)
              ? parent
              : undefined) ??
            (workspace.project_kind === "scratch" && forkSource ? yield* self().thread(forkSource) : undefined);

          if (workspace.project_kind === "scratch" && !inherited && request.cwd) {
            return yield* Effect.fail(new Invalid("a new no-project thread gets its own scratch directory"));
          }

          // A git worktree (docs/worktrees.md): the core made it (or the user chose one) before; it is the owner's,
          // in this project and workspace. Side threads stay in their parent's directory and worktree.
          const worktreeMode = [ui.WorkspaceMode.NEW_WORKTREE, ui.WorkspaceMode.EXISTING_WORKTREE].includes(
            request.workspaceMode,
          );

          if (worktreeMode && workspace.project_kind === "scratch")
            return yield* Effect.fail(new Invalid("a no-project thread has no repository for a worktree"));

          if (worktreeMode && !request.worktreeId && !preparationFingerprint)
            return yield* Effect.fail(new Invalid("choose a worktree for the thread"));

          const worktree =
            worktreeMode && !preparationFingerprint
              ? yield* self().ownWorktree(ownerUserId, request.worktreeId, workspace.project_id, workspace.id)
              : undefined;

          const requested = !worktree && !inherited && request.cwd ? normalizePath(request.cwd, style) : undefined;

          if (
            (workspace.project_kind !== "scratch" || !inherited) &&
            requested &&
            (!isAbsolutePath(request.cwd, style) ||
              !isWithinWorkspace(requested, workspace.root_path, style, workspace.os))
          ) {
            return yield* Effect.fail(new Invalid(`${request.cwd} is outside the workspace ${workspace.root_path}`));
          }

          const cwd =
            worktree?.path ??
            inherited?.cwd ??
            (workspace.project_kind === "scratch"
              ? scratchCwd(workspace.root_path, id, style)
              : (requested ?? workspace.root_path));

          const worktreeId = worktree?.id ?? inherited?.worktree_id ?? null;

          if (forkPlacement && (forkPlacement.cwd !== cwd || forkPlacement.worktree_id !== worktreeId))
            return yield* Effect.fail(
              new Invalid("The source thread switched worktrees. Retry the fork in its current directory."),
            );

          const access = yield* creationAccess(sql, ownerUserId, workspace.worker_id, request, automated);

          if (!supportsThreadPermission(request.provider, permissionModeOf(access.permissionMode)))
            return yield* Effect.fail(new Invalid(permissionGuidance(request.provider)));

          const audience = yield* creationAudience(
            sql,
            ownerUserId,
            request.parentThreadId,
            forkSource,
            request,
            automated,
          );

          if (sandboxProfile && access.permissionMode !== "FULL_AUTO")
            return yield* Effect.fail(new Invalid("Sandbox profiles require Full auto."));

          const source = parent ?? forkPlacement;
          const placement = { id: workspace.project_id, kind: workspace.project_kind };
          const advisor = yield* creationAdvisor(sql, ownerUserId, placement, request.advisor, source);

          const settings = creationSettings(request, access, moved ? undefined : automated, {
            advisor,
            handoff,
            sandboxProfile,
            agentRole: agentRole ?? forkRole,
          });

          yield* sql`
                  INSERT INTO threads (id, project_id, owner_user_id, kind, parent_thread_id, root_thread_id, depth, runtime, provider,
                                       provider_profile_id, worker_id, workspace_id, cwd, fork_source_thread_id, fork_after_turn_id, settings, status, title, title_source,
                                       worktree_id, creation_request_id, preparation_fingerprint, memory_audience, provider_binding_id, created_by_mcp)
                  VALUES (${id}, ${workspace.project_id}, ${ownerUserId}, ${parent ? "side" : "main"},
                          ${parent?.id ?? null}, ${parent?.root_thread_id ?? id}, ${parent ? parent.depth + 1 : 0}, 'worker', ${provider},
                          ${request.providerProfileId && request.providerProfileId !== "native" ? request.providerProfileId : null}, ${workspace.worker_id}, ${workspace.id}, ${preparationFingerprint ? null : cwd},
                          ${forkSource}, ${forkAfterTurn}, ${settings}, 'creating', ${request.title.trim() || request.initialMessage.trim().split("\n")[0]?.slice(0, 60) || "New thread"}, ${request.title.trim() ? "user" : "provisional"},
                          ${worktreeId}, ${request.clientRequestId || null}, ${preparationFingerprint ?? null}, ${audience}, ${moved?.providerBindingId?.toLowerCase() || null}, ${creationSource?.createdByMcp ? 1 : 0})`;

          if (!preparationFingerprint) yield* checkCheckoutAvailable(sql, workspace.worker_id, cwd);

          if (!moved) yield* recordCreatedThread(sql, id, automated?.subagent ?? false);

          if (automated) yield* recordAutomation(sql, ownerUserId, id, worktreeId, automated);

          if (request.initialMessage.trim() && !preparationFingerprint)
            yield* createInitialTurn(sql, id, ownerUserId, request, humanInitialInput);

          return yield* self().thread(id);
        }),
      ),
  };
}

function createInitialTurn(
  sql: SqlClient.SqlClient,
  id: string,
  ownerUserId: string,
  request: ui.CreateThreadRequest,
  humanAuthored?: boolean,
) {
  const { initialMessage: text, clientRequestId, playfulMode } = request;
  const input = humanAuthored ? withPlayfulHint({ text, message: text, humanAuthored }, text, playfulMode) : { text };

  return sql`INSERT INTO turns (id, thread_id, ordinal, trigger, author_user_id, client_request_id, input)
    VALUES (${Bun.randomUUIDv7()}, ${id}, 1, 'user', ${ownerUserId},
            ${clientRequestId || null}, ${JSON.stringify(input)})`;
}

/** Only internal callers can supply a platform handoff; public requests carry no settings object. */
function creationSettings(
  request: ui.CreateThreadRequest,
  access: { permissionMode: string; permissionModeNote?: string },
  automated: AutomatedAccess | undefined,
  options: {
    advisor?: JsonValue;
    handoff?: string | undefined;
    sandboxProfile?: SandboxProfileBinding | undefined;
    agentRole?: ThreadAgentRoleSnapshot | undefined;
  },
): string {
  const { advisor, handoff, sandboxProfile, agentRole } = options;

  return JSON.stringify({
    startedAutomatically: Boolean(automated),
    ...(automated?.browserOnly && { browserOnly: true }),
    ...(automated?.vaultGrantId && { vaultGrantId: automated.vaultGrantId }),
    model: request.model,
    effort: request.effort,
    serviceTier: request.serviceTier,
    advisor,
    ...access,
    instructions: request.instructions,
    ...agentRole,
    ...(handoff && { handoff }),
    ...(sandboxProfile && { sandboxProfile: toJson(SandboxProfileBindingSchema, sandboxProfile) }),
  });
}
