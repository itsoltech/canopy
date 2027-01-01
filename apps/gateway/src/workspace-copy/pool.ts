import type { ui } from "@canopy/contracts";
import { z } from "zod";
import type { GatewayCore } from "../core/core.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { coreRun } from "../core/core-broadcast.ts";
import { coreWorkerQuery } from "../core/core-mentions.ts";
import { NotFound } from "../store/index.ts";
import { clonePoolCheckout } from "./pool-clone.ts";
import { copyAttempt } from "./attempt.ts";
import { ownedCopyWorkspace, registerCopyManifest, requireCopyWorker } from "./source.ts";

export interface PoolCopy {
  gitHead?: string;
  id: string;
  sourceWorkspaceId: string;
  workerId: string;
  projectId: string;
  includeChanges: boolean;
  revision: string;
  signal: AbortSignal;
}

async function snapshot(
  core: GatewayCore,
  source: ui.Workspace,
  includeChanges: boolean,
  expectedRevision = "",
  signal?: AbortSignal,
) {
  await core.workerPools.store.checkSource(source.projectId, source.id);
  requireCopyWorker(core, source.workerId);

  const result = await coreWorkerQuery(
    core,
    source.workerId,
    {
      case: "workspaceCopy",
      value: {
        action: { case: "poolSnapshot", value: { rootPath: source.rootPath, includeChanges, expectedRevision } },
      },
    },
    120_000,
    { signal },
  );

  const preview = result.workspaceCopy?.poolPreview;

  if (!preview || !/^[0-9a-f]{64}$/.test(preview.revision))
    throw new InvalidError("Update the source worker to prepare a project snapshot.");

  if (expectedRevision && preview.revision !== expectedRevision)
    throw new InvalidError("The project changed. Review the files again.");

  return { preview, manifest: result.workspaceCopy?.manifest };
}

export async function previewPoolWorkspace(core: GatewayCore, sourceWorkspaceId: string, includeChanges: boolean) {
  const source = await ownedCopyWorkspace(core, sourceWorkspaceId);
  const { preview } = await snapshot(core, source, includeChanges);
  const { revision, head, branch, changedFiles, untrackedFiles, excluded } = preview;

  return { revision, head, branch, changedFiles, untrackedFiles, excluded };
}

export async function preparePoolWorkspace(core: GatewayCore, options: PoolCopy): Promise<string> {
  const { id, workerId, projectId, sourceWorkspaceId, includeChanges, revision, signal } = options;
  signal.throwIfAborted();

  if (!z.uuid().safeParse(id).success || !/^[0-9a-f]{64}$/.test(revision))
    throw new InvalidError("Review the project before starting a worker.");
  const source = await ownedCopyWorkspace(core, sourceWorkspaceId);

  if (source.workerId === workerId || source.projectId !== projectId) throw new NotFound("workspace not found");

  if (!(await coreRun(core, (store) => store.ownsWorker(workerId, core[coreState].options.userId))))
    throw new NotFound("worker not found");
  requireCopyWorker(core, workerId);

  if (options.gitHead) return clonePoolCheckout(core, options, options.gitHead);
  const { manifest } = await snapshot(core, source, includeChanges, revision, signal);

  // An empty token would make copyAttempt fall back to an ordinary full workspace scan.
  if (!manifest?.token || manifest.entries.some((e) => e.secret || e.ignored || e.symlink || e.blocked))
    throw new InvalidError("The worker could not prepare a safe project snapshot.");

  registerCopyManifest(core, source, manifest, false);

  const copy = await copyAttempt(
    core,
    {
      sourceRef: sourceWorkspaceId,
      targetRef: workerId,
      projectRef: projectId,
      poolRevision: revision,
      transferKey: id,
      parentPath: "/workspace",
      name: "project",
      selection: { manifestToken: manifest.token, ignoredPaths: [] },
    },
    signal,
    () => {},
    { keepStaged: false },
  );

  if (!copy.workspaceRef) throw new InvalidError("The worker could not add the project.");

  return copy.workspaceRef;
}
