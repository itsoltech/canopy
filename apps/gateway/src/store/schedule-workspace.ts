import { databaseNow, isSqlite, uuidSet } from "./storage-sql.ts";
import { create, fromJson } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import { reserveScheduleWorkspace } from "./schedule-worktree-preparation.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BusScheduleStore } from "./bus-schedules.ts";
import { sandboxCommandThread } from "./thread-sandbox.ts";
import { GatewayStore, Invalid } from "./store.ts";
import type { ScheduleRow } from "./agent-bus-types.ts";

export interface PreparedSchedule {
  readonly request: ui.CreateThreadRequest;
  readonly ownerId: string;
  readonly sandboxVersion?: bigint;
  readonly placement: { readonly id: string; readonly worker_id: string };
}

export const scheduleBusy = (sql: SqlClient.SqlClient, id: string) => sql`
  SELECT 1 FROM schedule_runs sr WHERE sr.schedule_id = ${id} AND (
    EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = sr.thread_id AND u.status IN ('queued', 'running')) OR
    EXISTS (SELECT 1 FROM thread_items i WHERE i.thread_id = sr.thread_id AND i.type = 'background_task' AND i.status = 'in_progress')
  ) LIMIT 1`;

/** All external workspace I/O happens before acquiring the schedule row lock or a transaction connection. */
export const prepareSchedule = (sql: SqlClient.SqlClient, input: Parameters<BusScheduleStore["fireSchedule"]>[0]) =>
  Effect.gen(function* () {
    const { schedule, eligibleWorkerIds, now } = input;

    if (!schedule.new_thread || !input.run || (schedule.until && now > new Date(schedule.until))) return;

    if (schedule.concurrency === "skip_if_running" && (yield* scheduleBusy(sql, schedule.id)).length) return;
    const spec = fromJson(ui.NewThreadScheduleSchema, schedule.new_thread);

    if (
      (spec.sandboxProfileId || spec.sandboxProfile) &&
      (!spec.sandboxProfileId ||
        !spec.sandboxProfile?.digest ||
        spec.sandboxProfile.profile?.id !== spec.sandboxProfileId ||
        spec.permissionMode !== PermissionMode.FULL_AUTO)
    )
      return yield* Effect.fail(new Invalid("This schedule has no valid saved sandbox profile for its selection."));

    const candidates = yield* sql<{
      id: string;
      worker_id: string;
      owner_user_id: string;
      project_kind: string;
      load: number;
    }>`
      SELECT pw.id, pw.worker_id, p.owner_user_id, p.kind AS project_kind,
        (SELECT CAST(count(*) AS INTEGER) FROM turns u JOIN threads t ON t.id=u.thread_id
         WHERE t.worker_id=pw.worker_id AND u.status IN ('queued','running')) AS load
      FROM project_workspaces pw JOIN workers w ON w.id=pw.worker_id JOIN projects p ON p.id=pw.project_id
      JOIN schedules s ON s.project_id=p.id
      WHERE s.id=${schedule.id} AND s.status='active' AND s.version=${schedule.version}
        AND s.lease_owner=${schedule.lease_owner} AND s.lease_until=${schedule.lease_until}
        AND s.next_run_at=${schedule.next_run_at} AND pw.archived_at IS NULL AND p.archived_at IS NULL
        AND w.archived_at IS NULL AND w.revoked_at IS NULL AND pw.worker_id IN (${uuidSet(sql, eligibleWorkerIds)})
        AND (${spec.placement !== "specific"} OR pw.id=${spec.workspaceId || null})`;

    const reservation = yield* reserveScheduleWorkspace(sql, schedule, spec, candidates);

    if (!reservation) return;
    const { placement, owner: ownerId, worktreeId, cwd } = reservation;

    const request = create(ui.CreateThreadRequestSchema, {
      projectId: schedule.project_id!,
      workspaceId: placement.id,
      provider: spec.provider,
      providerProfileId: spec.providerProfileId,
      model: spec.model,
      effort: spec.effort,
      serviceTier: spec.serviceTier,
      permissionMode: spec.permissionMode,
      ...(spec.sandboxProfileId && { sandboxProfileId: spec.sandboxProfileId }),
      title: spec.title,
      workspaceMode: reservation.mode,
      clientRequestId: worktreeId,
      worktreeId: cwd ? worktreeId : "",
      cwd,
      baseRef: spec.baseRef,
      initialMessage: schedule.prompt,
    });

    const prepared =
      input.prepareWorkspace && !cwd
        ? yield* Effect.tryPromise({
            try: () => input.prepareWorkspace!(request, ownerId, spec.parentThreadId),
            catch: () => new Invalid("Could not prepare the scheduled workspace; it will retry when available"),
          }).pipe(
            Effect.tapError(() =>
              sql.withTransaction(
                Effect.gen(function* () {
                  yield* sql`UPDATE schedules SET lease_until=${new Date(now.getTime() + 4_000)}
                WHERE id=${schedule.id} AND status='active' AND version=${schedule.version}
                  AND lease_owner=${schedule.lease_owner} AND lease_until=${schedule.lease_until}
                  AND next_run_at=${schedule.next_run_at}`;

                  if (worktreeId)
                    yield* sql`UPDATE schedule_worktree_preparations SET retry_after=${databaseNow(sql)}
                WHERE schedule_id=${schedule.id} AND worktree_id=${worktreeId}`;
                }),
              ),
            ),
          )
        : request;

    const confirm = input.confirmSandboxWorker;

    const sandboxVersion =
      spec.sandboxProfile && confirm ? yield* Effect.promise(() => confirm(placement.worker_id, spec)) : undefined;

    if (spec.sandboxProfile && sandboxVersion === undefined) return;

    return {
      request: prepared,
      ownerId,
      placement,
      ...(sandboxVersion !== undefined && { sandboxVersion }),
    } satisfies PreparedSchedule;
  });

/** Revalidate placement after external I/O; a paused/edited schedule is fenced by the caller first. */
export const placementAvailable = (
  sql: SqlClient.SqlClient,
  schedule: ScheduleRow,
  prepared: PreparedSchedule,
  permissionMode: PermissionMode,
) => sql`
  SELECT pw.id FROM project_workspaces pw JOIN workers w ON w.id=pw.worker_id JOIN projects p ON p.id=pw.project_id
  WHERE pw.id=${prepared.placement.id} AND pw.project_id=${schedule.project_id}
    AND pw.worker_id=${prepared.placement.worker_id} AND p.owner_user_id=${prepared.ownerId}
    AND pw.archived_at IS NULL AND p.archived_at IS NULL AND w.archived_at IS NULL AND w.revoked_at IS NULL
    AND (${permissionMode !== PermissionMode.FULL_ACCESS} OR ${isSqlite(sql) ? sql`json_type(w.capabilities,'$.fullAccess')='true'` : sql`w.capabilities->>'fullAccess' = 'true'`})
    ${
      prepared.sandboxVersion === undefined
        ? sql``
        : sql`AND EXISTS (
      SELECT 1 FROM worker_configs c WHERE c.worker_id=w.id AND c.version=${prepared.sandboxVersion}
    )`
    }`;

export const scheduledThread = (
  sql: SqlClient.SqlClient,
  schedule: ScheduleRow,
  spec: ui.NewThreadSchedule,
  prepared: PreparedSchedule,
) =>
  Effect.gen(function* () {
    const gateway = yield* GatewayStore;

    // The preparation key identifies the Git operation. The schedule ledger identifies this thread creation.
    let owner = yield* gateway.createThread(
      prepared.ownerId,
      { ...prepared.request, clientRequestId: "", initialMessage: "" },
      undefined,
      {
        permissionModeNote: spec.permissionModeNote,
        memoryAudience: schedule.memory_audience,
      },
      undefined,
      undefined,
      undefined,
      spec.sandboxProfile,
    );

    yield* sql`UPDATE threads SET origin='schedule', schedule_id=${schedule.id},
      schedule_name=${schedule.name || schedule.prompt.slice(0, 60)}, schedule_run=${schedule.runs + 1},
      title=${spec.title || schedule.prompt.split("\n")[0]!.slice(0, 60)} WHERE id=${owner.id}`;
    owner = yield* gateway.thread(owner.id);

    const command = yield* gateway.enqueueCommand({
      workerId: prepared.placement.worker_id,
      threadId: owner.id,
      command: { kind: { case: "createThread", value: sandboxCommandThread(gateway.threadSpec(owner)) } },
      ttlSeconds: 365 * 24 * 3600,
    });

    return { thread: owner, command, newWorktree: prepared.request.workspaceMode === ui.WorkspaceMode.NEW_WORKTREE };
  });
