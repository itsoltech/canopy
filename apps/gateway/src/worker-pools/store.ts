import { create, fromJsonString, toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { isSqlite } from "../store/storage-sql.ts";
import { SqlClient } from "effect/sql";
import { createHash } from "node:crypto";
import { coreState, InvalidError } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { PendingTasks, type TaskGrant } from "./automation.ts";
import type { PoolTemplate } from "./driver.ts";
import { CloudTunnels } from "./drivers/cloud/tunnels.ts";

export type Lease = {
  id: string;
  pool_id: string;
  template_hash: string;
  request_id: string | null;
  trial_request_id: string | null;
  project_id: string | null;
  source_workspace_id: string | null;
  revision: string;
  include_changes: number;
  git_head: string;
  git_branch: string;
  automation_kind: "" | "bot" | "agent";
  automation_id: string;
  automation_grant: string;
  max_task_usd: number;
  worker_id: string | null;
  workspace_id: string | null;
  enrollment_id: string | null;
  resource: string;
  state: string;
  created_ms: number;
  updated_ms: number;
  expires_ms: number;
  retire_on_start: number;
  error: string;
};

export function asLease(row: Lease, costUsd = 0) {
  return create(ui.WorkerPoolLeaseSchema, {
    id: row.id,
    trial: Boolean(row.trial_request_id),
    poolId: row.pool_id,
    projectId: row.project_id ?? "",
    sourceWorkspaceId: row.source_workspace_id ?? "",
    workerId: row.worker_id ?? "",
    workspaceId: row.workspace_id ?? "",
    state: row.state,
    error: row.error,
    revision: row.revision,
    includeChanges: Boolean(row.include_changes),
    gitHead: row.git_head,
    gitBranch: row.git_branch,
    automationKind: row.automation_kind,
    automationId: row.automation_id,
    maxTaskUsd: row.max_task_usd,
    createdMs: BigInt(row.created_ms),
    updatedMs: BigInt(row.updated_ms),
    expiresMs: BigInt(row.expires_ms),
    costUsd,
  });
}

export const templateHash = (t: PoolTemplate) =>
  createHash("sha256")
    .update(JSON.stringify(t, Object.keys(t).sort()))
    .digest("hex");

// Controllers serving the same gateway share its live tool requests, never another gateway’s.
const waiting = new WeakMap<GatewayCore, PendingTasks>();

export class PoolStore {
  readonly tunnels;
  readonly pending;
  readonly actions;
  readonly owner;
  constructor(
    readonly core: GatewayCore,
    readonly now: () => number,
  ) {
    this.pending = waiting.get(core) ?? new PendingTasks();
    this.tunnels = new CloudTunnels(core);
    waiting.set(core, this.pending);
    this.actions = core[coreState].actions;
    this.owner = core[coreState].options.userId;
  }

  async policy(t: PoolTemplate) {
    const [row] = await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<{ policy: string }>`
      SELECT policy FROM worker_pool_policies WHERE owner_user_id=${this.owner} AND pool_id=${t.id}
      AND template_hash=${templateHash(t)}`,
      ),
    );

    return row
      ? fromJsonString(ui.WorkerPoolPolicySchema, row.policy)
      : create(ui.WorkerPoolPolicySchema, {
          poolId: t.id,
          maxRunning: 2,
          idleMinutes: 10,
          retentionDays: 7,
          lifecycle: "suspend",
        });
  }

  validatePolicy(t: PoolTemplate, p: ui.WorkerPoolPolicy) {
    if (
      p.poolId !== t.id ||
      p.maxRunning < 1 ||
      p.maxRunning > 100 ||
      p.minReady > p.maxRunning ||
      p.idleMinutes < 1 ||
      p.idleMinutes > 1440 ||
      p.retentionDays < 1 ||
      p.retentionDays > 14 ||
      !Number.isFinite(p.monthlyUsd) ||
      p.monthlyUsd < 0 ||
      !["ephemeral", "suspend"].includes(p.lifecycle)
    )
      throw new InvalidError("Check pool limits and retention.");
  }

  async save(t: PoolTemplate, p: ui.WorkerPoolPolicy) {
    this.validatePolicy(t, p);
    await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO worker_pool_policies
      (owner_user_id,pool_id,template_hash,policy) VALUES (${this.owner},${t.id},${templateHash(t)},${toJsonString(ui.WorkerPoolPolicySchema, p)})
      ON CONFLICT(owner_user_id,pool_id) DO UPDATE SET policy=excluded.policy,template_hash=excluded.template_hash`,
      ),
    );
  }

  async costs(now = this.now()) {
    const date = new Date(now);
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);

    return this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<{ id: string; pool_id: string; total: number; monthly: number; reserved: number }>`
      SELECT l.id,l.pool_id,
        sum(max(0,coalesce(i.ended_ms,${now})-i.started_ms)*i.hourly_usd/3600000) total,
        sum(max(0,coalesce(i.ended_ms,${now})-max(i.started_ms,${start}))*i.hourly_usd/3600000) monthly,
        sum(CASE WHEN i.ended_ms IS NULL THEN max(0,l.expires_ms-${now})*i.hourly_usd/3600000 ELSE 0 END) reserved
      FROM worker_pool_intervals i JOIN worker_pool_leases l ON l.id=i.lease_id
      WHERE l.owner_user_id=${this.owner} AND (i.ended_ms IS NULL OR i.ended_ms>=${start} OR l.state<>'deleted')
      GROUP BY l.id,l.pool_id`,
      ),
    );
  }

  async checkSource(projectId: string, source: string) {
    const [row] = await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT w.id
      FROM project_workspaces w JOIN projects p ON p.id=w.project_id JOIN workers a ON a.id=w.worker_id
      WHERE w.id=${source} AND p.id=${projectId} AND p.owner_user_id=${this.owner} AND p.kind='project'
        AND a.owner_user_id=${this.owner} AND a.revoked_at IS NULL AND a.archived_at IS NULL
        AND p.archived_at IS NULL AND w.archived_at IS NULL AND NOT EXISTS
        (SELECT 1 FROM worker_pool_leases WHERE worker_id=a.id)`,
      ),
    );

    if (!row) throw new InvalidError("Choose an active project workspace on a permanent worker.");
  }

  async scheduledPools() {
    const rows = await this.actions.run(
      SqlClient.SqlClient.use((sql) =>
        !isSqlite(sql)
          ? Effect.succeed([])
          : sql<{ pool_id: string }>`SELECT pool_id FROM worker_pool_leases
          WHERE owner_user_id=${this.owner} AND state NOT IN ('deleted','failed','missing')
          UNION SELECT pool_id FROM worker_pool_policies WHERE owner_user_id=${this.owner}
          AND json_extract(policy,'$.enabled') AND json_extract(policy,'$.minReady')>0`,
      ),
    );

    return new Set(rows.map((r) => r.pool_id));
  }

  active() {
    return this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Lease>`SELECT * FROM worker_pool_leases
      WHERE owner_user_id=${this.owner} AND state NOT IN ('deleted','failed','missing') ORDER BY created_ms,id`,
      ),
    );
  }

  recent() {
    return this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Lease>`SELECT * FROM worker_pool_leases
      WHERE owner_user_id=${this.owner} AND state IN ('deleted','failed','missing')
      ORDER BY updated_ms DESC LIMIT 50`,
      ),
    );
  }

  async get(id: string) {
    const [lease] = await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Lease>`SELECT * FROM worker_pool_leases
      WHERE owner_user_id=${this.owner} AND id=${id}`,
      ),
    );

    if (!lease) throw new InvalidError("Worker request not found.");

    return lease;
  }

  async requested(id: string) {
    const [lease] = await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Lease>`SELECT * FROM worker_pool_leases
      WHERE owner_user_id=${this.owner} AND request_id=${id}`,
      ),
    );

    return lease;
  }

  async insert(t: PoolTemplate, input?: ui.RequestPoolWorkerRequest, trialId?: string, task?: TaskGrant) {
    const id = Bun.randomUUIDv7();
    const now = this.now();
    await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO worker_pool_leases
      (id,owner_user_id,pool_id,template_hash,request_id,trial_request_id,project_id,source_workspace_id,revision,include_changes,git_head,
      provider,profile_id,state,created_ms,updated_ms,automation_kind,automation_id,automation_grant,git_branch,max_task_usd)
      VALUES (${id},${this.owner},${t.id},${templateHash(t)},${input?.clientRequestId ?? null},${trialId ?? null},${input?.projectId ?? null},
      ${input?.sourceWorkspaceId ?? null},${input?.revision ?? ""},${input?.includeChanges ? 1 : 0},${input?.gitHead ?? ""},${t.provider},${t.profileId},
      ${input ? "queued" : "warming"},${now},${now},${task?.kind ?? ""},${task?.id ?? ""},
      ${task?.grantId ?? ""},${task?.branch ?? ""},${task?.maxTaskUsd ?? 0})`,
      ),
    );

    return this.get(id);
  }

  async attach(warm: Lease, request: Lease) {
    // The resource remains identifiable by its original allocation UUID. Transfer that identity
    // to the queued request without changing the user-visible request ID.
    await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE worker_pool_intervals SET lease_id=${request.id}
       WHERE lease_id=${warm.id} AND ended_ms IS NULL`,
      ),
    );
    await this.move(warm, "deleted", { resource: "" });

    return this.move(request, "creating", { resource: warm.resource, expires: Number(warm.expires_ms) });
  }

  async begin(row: Lease, t: PoolTemplate, state: string, retire = false, resource = row.resource) {
    const now = this.now();
    await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO worker_pool_intervals (lease_id,started_ms,hourly_usd)
       VALUES (${row.id},${now},${t.hourlyUsd})`,
      ),
    );

    return this.move(row, state, { resource, retire, expires: now + t.ttlMinutes * 60000 });
  }

  async move(
    row: Lease,
    state: string,
    options: {
      retire?: boolean;
      error?: string;
      resource?: string;
      expires?: number;
      enrollment?: string;
      workspace?: string;
    } = {},
  ) {
    const now = this.now();

    const [next] = await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<Lease>`UPDATE worker_pool_leases
      SET state=${state},retire_on_start=${options.retire ? 1 : 0},updated_ms=${now},error=${options.error ?? ""},
      resource=coalesce(${options.resource ?? null},resource),expires_ms=coalesce(${options.expires ?? null},expires_ms),
      enrollment_id=coalesce(${options.enrollment ?? null},enrollment_id),workspace_id=coalesce(${options.workspace ?? null},workspace_id)
      WHERE id=${row.id} AND owner_user_id=${this.owner} AND state=${row.state} AND resource=${row.resource} RETURNING *`,
      ),
    );

    if (!next) throw new InvalidError("This worker changed. Refresh and try again.");

    if (["stopped", "deleted", "failed", "missing"].includes(state))
      await this.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE worker_pool_intervals SET ended_ms=max(started_ms,${now})
       WHERE lease_id=${row.id} AND ended_ms IS NULL`,
        ),
      );

    return next;
  }

  async archived(id: string) {
    const [worker] = await this.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT id FROM workers WHERE owner_user_id=${this.owner}
      AND id=${id} AND archived_at IS NULL`,
      ),
    );

    return !worker;
  }
}
