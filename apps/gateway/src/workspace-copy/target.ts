import { create } from "@bufbuild/protobuf";
import { ui, WorkspaceCopyResultSchema } from "@canopy/contracts";
import { z } from "zod";
import { SqlClient } from "effect/sql";
import { Effect } from "effect";
import { copyTotals } from "@canopy/domain/workspace-copy";
import type { GatewayCore } from "../core/core.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { coreBackgroundFailure, coreRun } from "../core/core-broadcast.ts";
import { coreWorkerQuery } from "../core/core-mentions.ts";
import { coreWorkers } from "../core/core-providers.ts";
import { coreAddProject } from "../core/core-add-project.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { NotFound } from "../store/index.ts";
import { requireCopyWorker } from "./source.ts";

/** The destination home owns both the database record and the final workspace publication. */
export async function copyTarget(core: GatewayCore, request: ui.WorkspaceCopyTargetRequest, poolRevision?: string) {
  const owner = core[coreState].options.userId;
  const worker = (await coreWorkers(core)).find((w) => w.id === request.workerId);

  const project = (await coreRun(core, (s) => s.listProjects(owner))).find(
    (p) => p.id === request.projectId && p.kind !== "scratch",
  );

  if (!worker || !project) throw new NotFound("project or worker not found");
  requireCopyWorker(core, worker.id);
  const action = request.operation?.action;

  const finish = action?.case === "finish" || action?.case === "poolCloneFinish";

  if (action?.case === "poolCloneFinish" && !poolRevision)
    throw new InvalidError("Cloning is only available for the assigned pool worker.");

  const token =
    action?.case === "cancel"
      ? action.value
      : action?.case === "prepare" || action?.case === "write" || action?.case === "writeBatch" || finish
        ? action.value.token
        : "";

  if (!z.uuid().safeParse(token).success) throw new InvalidError("Invalid transfer identifier.");
  await checkPoolTarget(core, request, token, poolRevision);

  const resumed =
    action?.case === "prepare" &&
    action.value.resume &&
    // A copy without a verified previous job is prepared as a new job.
    (await coreRun(core, (s) => s.copyJob(owner, token)).catch((cause: unknown) => {
      if (!(cause instanceof NotFound))
        coreBackgroundFailure(core, "Could not check the existing workspace copy")(cause);
    })) !== undefined;

  if (action?.case === "prepare") {
    const totals = copyTotals(action.value.entries);
    await coreRun(core, (s) =>
      s.createCopyJob(owner, token, project.id, worker.id, request.sourceRef, totals.files, totals.bytes),
    );
  }

  const job = await coreRun(core, (s) => s.copyJob(owner, token));

  if (job.project_id !== project.id || job.worker_id !== worker.id || job.source_ref !== request.sourceRef)
    throw new NotFound("copy not found");

  if (job.status === "completed")
    return create(ui.WorkspaceCopyTargetResponseSchema, {
      directory: job.directory,
      workspaceRef: job.workspace_id ?? "",
    });

  if (action?.case === "cancel") {
    if (job.status === "writing") {
      await command(core, request);
      await coreRun(core, (s) => s.updateCopyJob(owner, token, "cancelled"));
      await coreRun(core, (s) => s.auditCopy(owner, token, "workspace_copy.cancelled"));
    }

    return create(ui.WorkspaceCopyTargetResponseSchema);
  }

  if (project.workspaces.some((w) => w.workerId === worker.id && w.rootPath !== job.directory))
    throw new InvalidError("This project already has a workspace on this worker.");

  if (action?.case === "prepare") {
    if (!resumed) await coreRun(core, (s) => s.auditCopy(owner, token, "workspace_copy.started"));
    await coreRun(core, (s) => s.updateCopyJob(owner, token, "writing"));
  } else if (job.status !== "writing" && !(finish && job.status === "committed"))
    throw new InvalidError("This copy has ended. Refresh the file list and retry.");

  const result =
    job.status === "committed"
      ? create(WorkspaceCopyResultSchema, { directory: job.directory })
      : await command(core, request);

  if (!finish && !(action?.case === "prepare" && result?.directory))
    return create(ui.WorkspaceCopyTargetResponseSchema, {
      directory: result?.directory ?? "",
      staged: result?.staged ?? [],
    });
  const directory = result?.directory;

  if (!directory) throw new InvalidError("The copied directory is unavailable. Retry the copy.");
  await coreRun(core, (s) => s.updateCopyJob(owner, token, "committed", directory));
  const existing = project.workspaces.find((w) => w.workerId === worker.id && w.rootPath === directory);

  const workspace =
    existing ??
    (
      await coreAddProject(
        core,
        create(ui.AddProjectRequestSchema, {
          projectId: project.id,
          workerId: worker.id,
          source: { case: "directoryPath", value: directory },
        }),
      )
    ).workspace;

  if (!workspace) throw new InvalidError("The workspace could not be added. Retry the copy.");
  await coreRun(core, (s) => s.updateCopyJob(owner, token, "completed", directory, workspace.id));
  await coreRun(core, (s) => s.auditCopy(owner, token, "workspace_copy.completed"));

  return create(ui.WorkspaceCopyTargetResponseSchema, { directory, workspaceRef: workspace.id });
}

/** Knowing a lease id must never let a regular copy or a linked RPC inject frames into a pool snapshot. */
async function checkPoolTarget(
  core: GatewayCore,
  request: ui.WorkspaceCopyTargetRequest,
  token: string,
  revision?: string,
) {
  const { actions, options } = core[coreState];
  const action = request.operation?.action;
  const cancelling = action?.case === "cancel";
  let expected: string | undefined;

  if (action?.case === "poolCloneFinish") expected = action.value.head;

  if (action?.case === "finish") expected = "";

  const [lease] = await actions.run(
    SqlClient.SqlClient.use((sql) =>
      isSqlite(sql)
        ? sql<{ allowed: number }>`
          SELECT CASE WHEN owner_user_id=${options.userId} AND id=${token}
            AND source_workspace_id=${request.sourceRef} AND project_id=${request.projectId}
            ${expected === undefined ? sql`` : sql`AND git_head=${expected}`}
            AND revision=${revision ?? ""} AND (state='copying' OR ${cancelling ? 1 : 0}=1)
            THEN 1 ELSE 0 END AS allowed
          FROM worker_pool_leases WHERE worker_id=${request.workerId}`
        : Effect.succeed([]),
    ),
  );

  if (revision ? !lease?.allowed : lease)
    throw new InvalidError("This worker can only receive the project snapshot requested for it.");
}

async function command(core: GatewayCore, request: ui.WorkspaceCopyTargetRequest) {
  if (!request.operation) throw new InvalidError("Choose a copy operation.");

  const result = await coreWorkerQuery(
    core,
    request.workerId,
    { case: "workspaceCopy", value: request.operation },
    request.operation.action.case === "poolCloneFinish" ? 180_000 : 60_000,
  );

  return result.workspaceCopy;
}
