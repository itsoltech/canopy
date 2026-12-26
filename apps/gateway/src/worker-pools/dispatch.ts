import { SqlClient } from "effect/sql";
import type { ui } from "@canopy/contracts";
import { requirePoolConnection } from "./connection.ts";
import { InvalidError } from "../errors.ts";
import { poolWorkerConfig } from "../store/worker-pool-config.ts";
import { activeActor, exceeds, grantActive, maximumRun, permitsActor, taskChanged } from "./automation.ts";
import type { Delegation } from "./task.ts";
import type { PoolTemplate } from "./driver.ts";
import { verifiedCheckout } from "./project-git.ts";
import { nextQueued } from "./research.ts";
import { PoolStore, templateHash, type Lease } from "./store.ts";

export function inScope(t: PoolTemplate, project: string) {
  return !t.projectIds.length || t.projectIds.includes(project);
}

export async function checkProfile(store: PoolStore, t: PoolTemplate, allowIncomplete = false) {
  if (!allowIncomplete && t.tailscale) requirePoolConnection(store, t);

  if (!allowIncomplete && !t.gatewayUrl)
    throw new InvalidError("The gateway address is missing. Choose “Edit pool” to set up the worker connection.");

  if (allowIncomplete && !t.profileId) return;

  if (!t.profileId) throw new InvalidError("The agent profile is missing. Choose “Edit pool” to set up model access.");

  const grant = await store.actions.run(
    SqlClient.SqlClient.use((sql) => poolWorkerConfig(sql, store.owner, t.provider + "/" + t.profileId)),
  );

  if (!grant.profiles.length)
    throw new InvalidError("Set up the pool’s provider profile with a shared API endpoint first.");
}

export function sameRequest(row: Lease, input: ui.RequestPoolWorkerRequest, task?: Delegation) {
  if (
    row.automation_kind !== (task?.grant.kind ?? "") ||
    row.automation_id !== (task?.grant.id ?? "") ||
    row.automation_grant !== (task?.grant.grantId ?? "") ||
    row.git_branch !== (task?.grant.branch ?? "") ||
    row.pool_id !== input.poolId ||
    row.project_id !== input.projectId ||
    row.source_workspace_id !== input.sourceWorkspaceId ||
    Boolean(row.include_changes) !== input.includeChanges ||
    row.git_head !== input.gitHead ||
    row.revision !== input.revision
  )
    throw new InvalidError("This request already belongs to a different project snapshot.");

  return row;
}

export function enqueue(store: PoolStore, t: PoolTemplate, input: ui.RequestPoolWorkerRequest, task?: Delegation) {
  return store.actions.transaction(async () => {
    const previous = await store.requested(input.clientRequestId);

    if (previous && !task) return sameRequest(previous, input);

    const policy = await store.policy(t);

    if (policy.revision !== input.poolRevision)
      throw new InvalidError("The pool changed. Review the project and pool again.");

    if (!inScope(t, input.projectId) || !policy.enabled)
      throw new InvalidError("This pool is unavailable for this project.");
    await store.checkSource(input.projectId, input.sourceWorkspaceId);

    if (task) {
      const { actor, grant } = task;
      const a = policy.automation;

      if (
        templateHash(t) !== task.template ||
        !t.allowAutomation ||
        input.includeChanges ||
        !permitsActor(a, actor) ||
        grant.kind !== actor.kind ||
        grant.id !== actor.id ||
        grant.grantId !== (a?.grantId ?? "") ||
        grant.maxTaskUsd !== (a?.maxTaskUsd ?? 0) ||
        (a?.source === "ssh" ? !input.gitHead || !a.branches.includes(grant.branch) : input.gitHead || grant.branch) ||
        !(await activeActor(store, actor, input.projectId))
      )
        throw taskChanged();
      await actor.recheck?.();
      task.signal?.throwIfAborted();

      if (previous) return sameRequest(previous, input, task);
    }

    if (input.gitHead) {
      if (input.includeChanges) throw new InvalidError("Choose a workspace copy to include local changes.");
      await verifiedCheckout(store, input.projectId, input.gitHead, input.revision, task?.grant.branch);
    }

    await checkProfile(store, t);

    if ((await store.active()).filter((row) => row.state === "queued").length >= 500)
      throw new InvalidError("The worker queue is full. Try again later.");

    return store.insert(t, input, undefined, task?.grant);
  });
}

export function spent(costs: readonly { pool_id: string; monthly: number }[], id: string) {
  return costs.reduce((sum, c) => sum + (c.pool_id === id ? Number(c.monthly) : 0), 0);
}

const active = (r: Lease) => !["queued", "stopped"].includes(r.state);

// A standby handoff keeps the reservation already made for that machine. Other starts
// reserve a full run. Each outstanding interval retains the rate it was started at.
async function capacity(store: PoolStore, t: PoolTemplate, p: ui.WorkerPoolPolicy, running: Lease[], standby = false) {
  if (!p.enabled || running.length + (standby ? 0 : 1) > p.maxRunning) return false;

  if (!p.monthlyUsd) return true;
  const costs = await store.costs();
  const reserved = costs.reduce((usd, row) => (row.pool_id === t.id ? usd + Number(row.reserved) : usd), 0);
  const projected = spent(costs, t.id) + reserved + (standby ? 0 : maximumRun(t));

  return !exceeds(projected, p.monthlyUsd);
}

export async function wake(store: PoolStore, t: PoolTemplate, row: Lease, retire = false, manual = false) {
  const running = (await store.active()).filter((r) => r.pool_id === t.id && active(r));
  const p = await store.policy(t);

  if (row.automation_kind) {
    // An owner can explicitly recover a stopped disk after revocation. Never silently remove its spending cap.
    if (!manual && !(await grantActive(store, t, p, row)))
      return store.move(row, "stopped", {
        error: "Automation access changed. Review the pool and resume this worker manually.",
      });
    const saved = Number(row.max_task_usd);
    const current = p.automation?.maxTaskUsd ?? 0;
    const cap = manual && current ? current : saved;

    if (cap) {
      const paid = Number((await store.costs()).find((c) => c.id === row.id)?.total ?? 0);

      if (exceeds(paid + maximumRun(t), cap)) {
        const error = "The task budget can’t cover another run. Raise the task limit before resuming.";

        if (!manual) return store.move(row, "stopped", { error });
        throw new InvalidError(error);
      }
    }

    if (cap !== saved)
      await store.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`
      UPDATE worker_pool_leases SET max_task_usd=${cap} WHERE owner_user_id=${store.owner} AND id=${row.id}`,
        ),
      );
  }

  if (!(await capacity(store, t, p, running)))
    throw new InvalidError("Check that the pool is enabled and has space and budget for another worker.");
  await checkProfile(store, t);

  return store.begin(row, t, "starting", retire);
}

/** A single SQLite write transaction claims a queue entry, a slot and its cost before any network call. */
export function dispatch(store: PoolStore, t: PoolTemplate, hostOnline = true, initial = "") {
  return store.actions.transaction(async () => {
    const p = await store.policy(t);
    const leases = (await store.active()).filter((row) => row.pool_id === t.id);

    // A managed pool may have been replaced between catalog lookup and this transaction.
    if (t.generation && !p.revision) return;
    const running = leases.filter(active);
    const queued = await nextQueued(store, leases);
    const warm = running.filter((row) => row.state === "warm");
    const blankCount = running.filter((row) => !row.request_id && !row.trial_request_id).length;
    // A suspended disk cannot be assigned to an empty standby machine. Leave a slot for its wake-up.
    const standby = leases.some((row) => row.state === "stopped") ? Math.min(p.minReady, p.maxRunning - 1) : p.minReady;

    const available = warm.find(
      (row) => Number(row.expires_ms) > store.now() + 60000 && row.template_hash === templateHash(t),
    );

    if (queued && (!p.enabled || queued.template_hash !== templateHash(t)))
      return store.move(queued, "failed", {
        error: "This pool changed or was disabled. Review the project and try again.",
      });

    if (queued && !(await grantActive(store, t, p, queued)))
      return store.move(queued, "failed", { error: taskChanged(queued).message });

    if (warm.length && (running.length > p.maxRunning || !p.enabled || (!queued && blankCount > standby) || !available))
      return store.move(warm[0]!, "deleting");

    if (!p.enabled || (!queued && blankCount >= standby)) return;

    const waiting = "The Docker host worker is offline. Canopy retries automatically when it reconnects.";

    if (!hostOnline) {
      if (queued && queued.error !== waiting) return store.move(queued, "queued", { error: waiting });

      return;
    }

    const handoff = queued && available;

    if (!(await capacity(store, t, p, running, Boolean(handoff)))) {
      const error =
        handoff || running.length < p.maxRunning
          ? "The remaining monthly budget can’t cover a full run. Review the budget in Edit policy."
          : "All worker slots are in use. Canopy retries when a slot opens.";

      if (queued && queued.error !== error) return store.move(queued, "queued", { error });

      return;
    }

    if (queued && available) return store.attach(available, queued);

    if (queued) return store.begin(queued, t, "creating", false, initial);
    const recent = await store.recent();

    if (
      recent.some(
        (row) => row.pool_id === t.id && row.state === "failed" && Number(row.updated_ms) > store.now() - 300_000,
      )
    )
      return;
    await checkProfile(store, t);
    const blank = await store.insert(t);

    return store.begin(blank, t, "warming", false, initial);
  });
}

/** A confirmed test has its own reservation. It cannot consume a standby machine or start queued work. */
export async function beginTrial(store: PoolStore, t: PoolTemplate, requestId: string, initial = "") {
  const running = (await store.active()).filter((r) => r.pool_id === t.id && active(r));
  const policy = await store.policy(t);

  if (!(await capacity(store, t, { ...policy, enabled: true }, running)))
    throw new InvalidError("Free a slot and check the monthly budget before starting a test worker.");
  await checkProfile(store, t);
  const trial = await store.insert(t, undefined, requestId);

  return store.begin(trial, t, "creating", false, initial);
}
