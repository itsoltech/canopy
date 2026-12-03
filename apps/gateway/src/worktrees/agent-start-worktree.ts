import { create, toBinary } from "@bufbuild/protobuf";
import { CommandSchema, PermissionMode, ui, type GitRefs } from "@canopy/contracts";
import { BusRefusal } from "../core/agent-bus-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { initialBranch } from "./branch-names.ts";
import { corePrepareWorkspace, createWorktree, type PreparedWorkspace } from "./core-worktrees.ts";
import { SqlClient } from "effect/sql";
import { coreRun, coreLog } from "../core/core-broadcast.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { databaseNow, rowLock } from "../store/storage-sql.ts";
import type { WorktreeRow } from "../store/worktrees.ts";
import { deliverRemoval, worktreeTarget } from "./lifecycle.ts";
import { discoveredId } from "./discovery.ts";

const fullCommit = /^[a-f0-9]{40}$|^[a-f0-9]{64}$/i;

function localBase(refs: GitRefs, baseRef: string) {
  const base = baseRef.trim() || refs.defaultBranch || "HEAD";

  if (fullCommit.test(base)) return base.toLowerCase();

  if (base === "HEAD") return refs.worktrees.find((worktree) => worktree.path === refs.repoRoot)?.headCommit;

  const name = base.replace(/^refs\/(?:heads|remotes)\//, "");

  return refs.refs.find((ref) => ref.name === name)?.commit;
}

/** Resolve an immutable local base before using the worker's hook-free agent checkout. */
async function prepareAgentStartWorktree(
  core: GatewayCore,
  request: ui.CreateThreadRequest,
  id: string,
): Promise<PreparedWorkspace> {
  if (request.permissionMode === PermissionMode.READ_ONLY)
    throw new BusRefusal("Choose checkout to start a read-only thread.");

  const listing = await core.listGitRefs(create(ui.ListGitRefsRequestSchema, { workspaceId: request.workspaceId }));

  if (!listing.supported || !listing.refs?.isRepo)
    throw new BusRefusal(listing.detail || "Choose a Git workspace to create a worktree.");

  const base = localBase(listing.refs, request.baseRef);

  if (!base || !fullCommit.test(base))
    throw new BusRefusal("Choose an existing branch or full commit in the destination repository.");

  const suffix = id.slice(-8);

  const branch = initialBranch(listing.settings ?? create(ui.WorktreeSettingsSchema), {
    message: request.initialMessage,
    title: request.title,
    shortId: suffix,
    random: suffix,
  });

  const { row } = await createWorktree(core, { ...request, baseRef: base }, undefined, {
    id,
    branch: branch.endsWith(suffix) ? branch : `${branch}-${suffix}`,
    commandId: `start-thread-worktree/${id}`,
  });

  return { request: { ...request, worktreeId: row.id, cwd: row.path }, createdWorktree: row };
}

/** A lost worker acknowledgement reuses its command ID. A removed checkout needs a fresh journal entry. */
export async function prepareAgentWorkspace(core: GatewayCore, request: ui.CreateThreadRequest, independent: boolean) {
  const { actions, options } = core[coreState];
  let id = discoveredId(request.workspaceId, request.clientRequestId);

  for (;;) {
    const [existing] = await actions.run(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{
            removed_at: string | null;
            removal_token: string | null;
          }>`SELECT removed_at, removal_token FROM worktrees
        WHERE id=${id} AND owner_user_id=${options.userId}`,
      ),
    );

    if (!existing?.removed_at) {
      if (existing?.removal_token)
        throw new InvalidError("Worktree cleanup is still in progress. Try again after it finishes.");
      break;
    }

    id = discoveredId(id, request.clientRequestId);
  }

  const prepared = independent
    ? await prepareAgentStartWorktree(core, request, id)
    : await corePrepareWorkspace(core, request, undefined, id);

  if (prepared.createdWorktree?.id !== id)
    throw new InvalidError("The prepared worktree already belongs to another request.");

  return prepared;
}

/** Reserve only our unattached checkout. A committed thread (including the replay winner) keeps its worktree. */
export async function discardAgentWorktree(core: GatewayCore, tree: WorktreeRow) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  const pending = await actions.transaction(async () => {
    await actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT id FROM worktrees WHERE id=${tree.id} AND owner_user_id=${userId} ${rowLock(sql)}`,
      ),
    );
    const [row] = await coreRun(core, (s) => s.worktreeInventory(userId, "", "", tree.id));

    if (!row || row.busy || row.external || row.removed_at || row.removal_token) return;

    const command = create(CommandSchema, {
      commandId: Bun.randomUUIDv7(),
      kind: {
        case: "removeWorktree",
        value: {
          target: worktreeTarget(row, create(ui.WorktreeSettingsSchema)),
          expectedHeadCommit: tree.base_commit,
          requireUnchanged: true,
        },
      },
    });

    const reserved = await actions.run(
      SqlClient.SqlClient.use(
        (sql) =>
          sql`UPDATE worktrees SET removal_token=${command.commandId}, removal_command=${toBinary(CommandSchema, command)},
        removal_started_at=${databaseNow(sql)} WHERE id=${tree.id} AND owner_user_id=${userId}
        AND NOT EXISTS (SELECT 1 FROM project_workspaces WHERE worker_id=${tree.worker_id} AND root_path=${tree.path})
        AND NOT EXISTS (SELECT 1 FROM threads WHERE worktree_id=${tree.id} OR (worker_id=${tree.worker_id} AND cwd=${tree.path}))
        RETURNING id`,
      ),
    );

    return reserved.length ? { row, command } : undefined;
  });

  if (pending) {
    try {
      await deliverRemoval(core, pending.row, pending.command);
    } catch {
      // Disconnects leave the reservation for the cleanup scheduler; Git refuses changed checkouts.
      coreLog(core, `Could not remove the prepared worktree ${tree.id}; check its cleanup status.`);
    }
  }
}
