import { toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { ResearchConfig, ResearchFleet, ResearchPoolPlan } from "@canopy/domain/autoresearch";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createHash } from "node:crypto";
import { ownerModule } from "../store/module-access.ts";
import { isSqlite, uuidSet } from "../store/storage-sql.ts";
import type { Lease, PoolStore } from "./store.ts";

// Operator templates have no revision UUID. Bind both kinds of pool to their full policy,
// template, and the number and cost limit the owner reviewed for this commit.
export function researchPoolRevision(
  hash: string,
  policy: ui.WorkerPoolPolicy,
  plan: Pick<ResearchPoolPlan, "count" | "maxCostUsd">,
  workspaceId: string,
  commit: string,
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        hash,
        toJsonString(ui.WorkerPoolPolicySchema, policy),
        plan.count,
        plan.maxCostUsd,
        workspaceId,
        commit,
      ]),
    )
    .digest("hex");
}

export function needsFiles(fleet: ResearchFleet) {
  return Boolean(fleet.dataPaths.length || fleet.outputPaths.length || fleet.inputs?.length || fleet.reuse?.length);
}

export function supportsResearch(capabilities: readonly string[], files: boolean) {
  return (
    capabilities.includes("autoresearch_v2") &&
    capabilities.includes("full_access") &&
    (!files || capabilities.includes("autoresearch_files_v1"))
  );
}

export function matchesLease(config: ResearchConfig, ids: readonly string[] | undefined, row: Lease) {
  return (
    row.pool_id === config.fleet?.pool?.poolId &&
    row.project_id === config.projectId &&
    row.source_workspace_id === config.workspaceId &&
    !row.automation_kind &&
    !row.git_head &&
    !row.include_changes &&
    !!row.request_id &&
    !!ids?.includes(row.request_id)
  );
}

type Reservation = {
  status: string;
  revision: string;
  count: number;
  maxCostUsd: number;
  deadline: number | null;
  commit: string;
  files: number;
};

// Only the gateway issues these request IDs. A workspace in the fleet can also belong
// to an ordinary lease selected by the owner. It must never give us release authority.
export async function researchReservation(store: PoolStore, row: Lease) {
  if (!row.request_id || row.automation_kind || row.git_head || row.include_changes) return;

  const [reservation] = await store.actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<Reservation>`
      SELECT r.status,r.state_json->>'$.run.config.fleet.pool.revision' revision,
        r.state_json->>'$.run.config.fleet.pool.count' count,
        r.state_json->>'$.run.config.fleet.pool.maxCostUsd' maxCostUsd,
        (r.state_json->>'$.run.createdAt')+60000*(r.state_json->>'$.run.config.maxMinutes') deadline,
        r.state_json->>'$.run.revision' AS "commit",
        (coalesce(json_array_length(r.state_json,'$.run.config.fleet.inputs'),0)>0
          OR json_array_length(r.state_json,'$.run.config.fleet.outputPaths')>0) files
      FROM autoresearch_runs r, json_each(r.state_json,'$.poolRequests') q
      WHERE r.owner_user_id=${store.owner} AND r.project_id=${row.project_id}
        AND instr(r.state_json,${row.request_id})>0
        AND q.value=${row.request_id} AND r.state_json->>'$.run.config.fleet.pool.poolId'=${row.pool_id}
        AND r.state_json->>'$.run.config.workspaceId'=${row.source_workspace_id}`,
    ),
  );

  return reservation;
}

export async function researchAdmitted(store: PoolStore, row: Lease, policy: ui.WorkerPoolPolicy) {
  const request = await researchReservation(store, row);

  if (!request) return true;

  return (
    policy.enabled &&
    (request.deadline === null || store.now() < request.deadline) &&
    (request.status === "running" || (row.state !== "queued" && request.status === "paused")) &&
    request.revision ===
      researchPoolRevision(row.template_hash, policy, request, row.source_workspace_id!, request.commit)
  );
}

// A paused reservation may resume in the same position. Let other requests pass it.
export async function nextQueued(store: PoolStore, leases: readonly Lease[]) {
  const queue = leases.filter((row) => row.state === "queued");
  const first = queue[0];

  if (!first || first.automation_kind || first.git_head || first.include_changes) return first;

  const held = await store.actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<{ id: string }>`
        SELECT q.value id FROM autoresearch_runs r, json_each(r.state_json,'$.poolRequests') q
        WHERE r.owner_user_id=${store.owner} AND r.status IN ('running','paused')
          AND (r.status='paused' OR NOT ${ownerModule(sql, store.owner, "threads")})
          AND r.state_json->>'$.run.config.fleet.pool.poolId'=${first.pool_id}`,
    ),
  );

  const blocked = new Set(held.map((row) => row.id));

  return queue.find((row) => !blocked.has(row.request_id!));
}

export function poolRuns(store: PoolStore, candidates: readonly string[] | undefined) {
  return store.actions.run(
    SqlClient.SqlClient.use((sql) =>
      !isSqlite(sql)
        ? Effect.succeed([])
        : sql<{ id: string; status: string }>`
      SELECT id,status FROM autoresearch_runs WHERE owner_user_id=${store.owner} AND ${
        candidates ? sql`id IN (${uuidSet(sql, candidates)})` : sql`json_array_length(state_json,'$.poolRequests')>0`
      }`,
    ),
  );
}
