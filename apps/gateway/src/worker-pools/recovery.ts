import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { coreState } from "../core/core-context.ts";
import { coreWorkerQuery } from "../core/core-mentions.ts";
import type { GatewayCore } from "../core/core.ts";
import { uuidSet } from "../store/storage-sql.ts";
import { transferOperation } from "../thread-transfers/worker-io.ts";
import { poolActivity } from "./activity.ts";

interface Placement {
  id: string;
  git_head: string;
  workspace_id: string;
  root: string;
  destination: string;
  destination_root: string;
  source_workspace_id: string;
}

interface Member {
  id: string;
  root_thread_id: string;
  cwd: string;
  provider_thread_id: string;
}

interface Move {
  main: Member;
  expectedHead: string;
  members: Member[];
}

interface Receipt extends Move {
  transfer: string;
  targetCwd: string;
}

/** Never infer the destination from the project's first available workspace or from a worker name. */
async function placement(core: GatewayCore, worker: string, origin: string, completed: readonly string[]) {
  const { actions, options } = core[coreState];

  const [row] = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<Placement>`
    SELECT l.id,l.git_head,l.workspace_id,pool.root_path AS root,l.source_workspace_id,
      dest.id AS destination, durable.root_path AS destination_root
    FROM worker_pool_leases l
    JOIN projects p ON p.id=l.project_id AND p.owner_user_id=l.owner_user_id
    JOIN workers host ON host.id=l.worker_id AND host.owner_user_id=l.owner_user_id
    JOIN project_workspaces pool ON pool.id=l.workspace_id AND pool.project_id=l.project_id AND pool.worker_id=l.worker_id
    JOIN project_workspaces durable ON durable.id=l.source_workspace_id AND durable.project_id=l.project_id
    JOIN workers dest ON dest.id=durable.worker_id AND dest.owner_user_id=l.owner_user_id
    WHERE l.owner_user_id=${options.userId} AND l.worker_id=${worker} AND l.source_workspace_id=${origin}
      AND l.state='recovering' AND p.kind='project' AND p.archived_at IS NULL
      AND pool.archived_at IS NULL AND durable.archived_at IS NULL
      AND host.revoked_at IS NULL AND host.archived_at IS NULL AND dest.revoked_at IS NULL AND dest.archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM worker_pool_leases WHERE worker_id=dest.id)
      AND NOT EXISTS (SELECT 1 FROM project_workspaces w JOIN projects other ON other.id=w.project_id
        WHERE w.worker_id=l.worker_id AND w.id<>l.workspace_id AND other.kind<>'scratch')
      AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.project_id=p.id AND s.status IN ('active','paused')
        AND s.target='new_thread' AND l.workspace_id=s.new_thread->>'workspaceId')
      AND NOT EXISTS (SELECT 1 FROM thread_transfers x WHERE x.source_worker_id=l.worker_id
        AND x.state='done' AND x.id NOT IN (${uuidSet(sql, completed)}))
      AND NOT EXISTS (SELECT 1 FROM worktrees w WHERE w.worker_id=l.worker_id AND w.removed_at IS NULL
        AND (w.owner_user_id<>l.owner_user_id OR w.workspace_id<>l.workspace_id OR w.external
          OR NOT EXISTS (SELECT 1 FROM threads t WHERE t.worker_id=l.worker_id AND t.worktree_id=w.id)
          AND NOT EXISTS (SELECT 1 FROM thread_transfers x WHERE x.source_worktree_id=w.id
             AND x.id IN (${uuidSet(sql, completed)}))))
  `,
    ),
  );

  return row;
}

/** Count every row, including archived and soft-deleted threads. The transfer service skips deleted side threads. */
async function assigned(core: GatewayCore, worker: string, scope: Placement) {
  const { actions, options } = core[coreState];

  return actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<Member>`
    SELECT id,root_thread_id,cwd,provider_thread_id FROM threads WHERE worker_id=${worker}
      AND owner_user_id=${options.userId} AND workspace_id=${scope.workspace_id}
      AND deleted_at IS NULL AND moved_to IS NULL AND status IN ('idle','interrupted','failed','archived')
      AND provider IN ('codex','claude') AND nullif(provider_thread_id,'') IS NOT NULL AND cwd IS NOT NULL
      AND preparation_fingerprint IS NULL
    ORDER BY depth,id`,
    ),
  );
}

async function preflight(core: GatewayCore, worker: string, scope: Placement) {
  const members = await assigned(core, worker, scope);
  const { actions } = core[coreState];

  const [extra] = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql`
    SELECT 1 FROM threads WHERE worker_id=${worker} AND id NOT IN (${uuidSet(
      sql,
      members.map((m) => m.id),
    )}) LIMIT 1`,
    ),
  );

  if (extra) return;
  const moves: Move[] = [];

  for (const main of members.filter((m) => m.id === m.root_thread_id)) {
    const family = members.filter((m) => m.root_thread_id === main.id);

    const preview = await core.threadTransfers.preview(
      create(ui.ThreadTransferPreviewRequestSchema, {
        threadId: main.id,
        workerId: scope.destination,
      }),
    );

    if (
      preview.blocked ||
      !preview.head ||
      preview.localFiles.length ||
      preview.threads !== family.length ||
      !preview.workspaceIds.includes(scope.source_workspace_id)
    )
      return;
    moves.push({ main, expectedHead: preview.head, members: family });
  }

  if (moves.reduce((n, move) => n + move.members.length, 0) !== members.length) return;

  return moves;
}

async function transfer(
  core: GatewayCore,
  worker: string,
  scope: Placement,
  move: Move,
  signal?: AbortSignal,
): Promise<Receipt | undefined> {
  const deadline = Date.now() + 10 * 60_000;

  let result = await core.threadTransfers.start(
    create(ui.StartThreadTransferRequestSchema, {
      threadId: move.main.id,
      workerId: scope.destination,
      workspaceId: scope.source_workspace_id,
      expectedHead: move.expectedHead,
    }),
  );

  while (result.state !== "done") {
    if (
      result.state === "aborted" ||
      Date.now() > deadline ||
      !core.link.connections.get(worker)?.isOpen ||
      !core.link.connections.get(scope.destination)?.isOpen
    )
      return;

    signal?.throwIfAborted();
    await Bun.sleep(500);
    result = await core.threadTransfers.get({ id: result.id });
  }

  if (
    result.sourceWorkerId !== worker ||
    result.targetWorkerId !== scope.destination ||
    !result.targetCwd ||
    result.threadId !== move.main.id
  )
    return;

  return { ...move, transfer: result.id, targetCwd: result.targetCwd };
}

async function confirmed(core: GatewayCore, worker: string, scope: Placement, receipt: Receipt) {
  const { actions, options } = core[coreState];

  const rows = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<{ id: string; provider_thread_id: string }>`
    SELECT t.id,t.provider_thread_id FROM thread_transfers x
    JOIN worktrees w ON w.id=x.target_worktree_id AND w.owner_user_id=x.owner_user_id AND w.path=x.target_cwd
      AND w.workspace_id=x.target_workspace_id AND w.worker_id=x.target_worker_id
    JOIN threads t ON t.id IN (SELECT value FROM json_each(x.family)) AND t.owner_user_id=x.owner_user_id
      AND t.worker_id=w.worker_id AND t.workspace_id=w.workspace_id AND t.worktree_id=w.id AND t.cwd=w.path
    WHERE x.owner_user_id=${options.userId} AND x.id=${receipt.transfer} AND x.state='done'
      AND x.source_worker_id=${worker} AND x.source_workspace_id=${scope.workspace_id}
      AND x.target_worker_id=${scope.destination} AND x.target_workspace_id=${scope.source_workspace_id}
      AND x.source_cwd=${receipt.main.cwd} AND x.expected_head=${receipt.expectedHead} AND x.target_cwd=${receipt.targetCwd}
      AND w.removed_at IS NULL AND w.removal_token IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
      AND t.transfer_pending_id IS NULL`,
    ),
  );

  return (
    rows.length === receipt.members.length &&
    receipt.members.every((m) => rows.some((row) => row.id === m.id && row.provider_thread_id === m.provider_thread_id))
  );
}

async function inspect(core: GatewayCore, worker: string, cwd: string, signal?: AbortSignal) {
  const { summary } = await transferOperation(
    core,
    worker,
    { action: { case: "inspect", value: { cwd, verifyPoolCheckout: true } } },
    120_000,
    signal,
  );

  if (
    !summary?.head ||
    summary.blocked ||
    summary.localFiles.length ||
    summary.missingSessions.length ||
    !/^[0-9a-f]{64}$/.test(summary.checkoutSha256)
  )
    return;

  return summary;
}

async function tips(core: GatewayCore, worker: string, repoPath: string, signal?: AbortSignal) {
  return (await transferOperation(core, worker, { action: { case: "tips", value: { repoPath } } }, 30_000, signal))
    .tips;
}

/** All registered Git worktrees need a return path. Check for additional branch tips outside those heads. */
async function inventory(
  core: GatewayCore,
  worker: string,
  scope: Placement,
  paths: Set<string>,
  signal?: AbortSignal,
) {
  const { gitRefs } = await coreWorkerQuery(
    core,
    worker,
    {
      case: "listGitRefs",
      value: { repoPath: scope.root, worktreesOnly: true, freshWorktrees: true },
    },
    30_000,
    { requiredCapability: "git_worktree_discovery", signal },
  );

  if (
    !gitRefs?.isRepo ||
    gitRefs.worktreesDetail ||
    gitRefs.worktrees.length !== paths.size ||
    gitRefs.worktrees.some(
      (w) => !paths.has(w.path) || !w.headCommit || w.unavailableReason || w.missing || w.prunable || w.locked,
    )
  )
    return false;
  const heads = new Set(gitRefs.worktrees.map((w) => w.headCommit));

  const sourceTips = await tips(core, worker, scope.root, signal);

  if (sourceTips.length >= 2000) return false;

  if (sourceTips.every((tip) => heads.has(tip))) return true;
  const durable = new Set(await tips(core, scope.destination, scope.destination_root, signal));

  return sourceTips.every((tip) => heads.has(tip) || durable.has(tip));
}

async function sourceProof(core: GatewayCore, worker: string, scope: Placement, plan: Move[], signal?: AbortSignal) {
  const paths = new Set([scope.root, ...plan.map((m) => m.main.cwd)]);

  if (!(await inventory(core, worker, scope, paths, signal))) return;
  const proof = new Map<string, string>();

  for (const cwd of paths) {
    const current = await inspect(core, worker, cwd, signal);

    if (!current) return;
    const movers = plan.filter((m) => m.main.cwd === cwd);

    if (movers.some((m) => m.expectedHead !== current.head)) return;

    if (!movers.length) {
      // No family to carry the root. Verify that the clean checkout is already on the durable worker.
      if (current.changedFiles || current.untrackedFiles) return;

      const { summary } = await transferOperation(
        core,
        scope.destination,
        {
          action: { case: "inspect", value: { cwd: scope.destination_root } },
        },
        120_000,
        signal,
      );

      if (!summary?.head || summary.blocked) return;

      if (summary.head !== current.head) {
        // A different local branch is fine for an untouched SSH clone. Exclude temporary transfer refs.
        if (scope.git_head !== current.head) return;
        const durable = await tips(core, scope.destination, scope.destination_root, signal);

        if (!durable.includes(current.head)) return;
      }
    }

    proof.set(cwd, current.checkoutSha256);
  }

  return proof;
}

async function recover(core: GatewayCore, worker: string, origin: string, signal?: AbortSignal) {
  signal?.throwIfAborted();

  if ((await poolActivity(core, worker)).busy) return false;
  const scope = await placement(core, worker, origin, []);
  const source = core.link.connections.get(worker);

  if (!scope || !source?.isOpen || !core.link.connections.get(scope.destination)?.isOpen) return false;
  const plan = await preflight(core, worker, scope);

  if (!plan) return false;
  const releases: Array<() => void> = [];
  const receipts: Receipt[] = [];

  try {
    const paths = new Set([scope.root, ...plan.map((m) => m.main.cwd)]);

    for (const cwd of paths) releases.push(await core.threadTransfers.writes.block(worker, cwd));

    const before = await sourceProof(core, worker, scope, plan, signal);

    if (!before) return false;

    for (const move of plan) {
      signal?.throwIfAborted();

      if ((await poolActivity(core, worker)).busy) return false;
      const receipt = await transfer(core, worker, scope, move, signal);

      if (!receipt) return false;
      receipts.push(receipt);
    }

    for (const receipt of receipts) {
      const copied = await inspect(core, scope.destination, receipt.targetCwd, signal);

      if (!copied || copied.checkoutSha256 !== before.get(receipt.main.cwd)) return false;
    }

    const after = await sourceProof(core, worker, scope, plan, signal);

    if (!after || [...before].some(([cwd, digest]) => after.get(cwd) !== digest)) return false;

    return await core[coreState].actions.transaction(async () => {
      for (const receipt of receipts) if (!(await confirmed(core, worker, scope, receipt))) return false;

      const final = await placement(
        core,
        worker,
        origin,
        receipts.map((r) => r.transfer),
      );

      const activity = await poolActivity(core, worker);

      return (
        !signal?.aborted &&
        final?.id === scope.id &&
        final.git_head === scope.git_head &&
        final.workspace_id === scope.workspace_id &&
        final.destination === scope.destination &&
        final.destination_root === scope.destination_root &&
        final.root === scope.root &&
        !activity.busy &&
        !activity.hasThreads &&
        core.link.connections.get(worker) === source &&
        source.isOpen &&
        Boolean(core.link.connections.get(scope.destination)?.isOpen)
      );
    });
  } finally {
    for (const release of releases) release();
  }
}

/** Only an affirmative proof authorizes deletion. The caller retains the lease on any failure. */
export async function recoverPoolWork(
  core: GatewayCore,
  workerId: string,
  sourceWorkspaceId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    return await recover(core, workerId, sourceWorkspaceId, signal);
  } catch {
    return false;
  }
}
