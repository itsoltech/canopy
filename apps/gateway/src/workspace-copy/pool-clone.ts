import { create } from "@bufbuild/protobuf";
import { WorkspaceCopyEntrySchema } from "@canopy/contracts";
import { COPY_FRAME_BYTES } from "@canopy/domain/workspace-copy";
import { createHash } from "node:crypto";
import { open, unlink, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GatewayCore } from "../core/core.ts";
import { InvalidError } from "../errors.ts";
import { readGitRemote, type GitRemote } from "../worker-pools/git-remote.ts";
import { verifiedCheckout } from "../worker-pools/project-git.ts";
import type { PoolCopy } from "./pool.ts";
import { targetCall, type TargetCall } from "./routes.ts";
import { totalDigest } from "./transfer.ts";

const path = "canopy-clone.pack";

async function forwardPack(file: FileHandle, target: TargetCall, token: string, head: string, remote: GitRemote) {
  const { size } = await file.stat();
  const entry = create(WorkspaceCopyEntrySchema, { path, mode: 0o600, size: BigInt(size), included: true });

  const prepared = await target({
    action: {
      case: "prepare",
      value: {
        token,
        parentPath: "/workspace",
        name: "project",
        entries: [entry],
        bytes: entry.size,
        resume: true,
      },
    },
  });

  if (prepared.workspaceRef) return prepared.workspaceRef;

  const digest = createHash("sha256");
  let offset = 0;
  let hash = "";

  while (offset < size) {
    const buffer = Buffer.allocUnsafe(Math.min(COPY_FRAME_BYTES, size - offset));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);

    if (!bytesRead) throw new InvalidError("The Git download was interrupted. Try again.");
    const data = buffer.subarray(0, bytesRead);
    digest.update(data);
    const last = offset + bytesRead === size;

    if (last) hash = digest.digest("hex");
    await target({
      action: { case: "write", value: { token, path, data, last, offset: BigInt(offset), sha256: hash } },
    });
    offset += bytesRead;
  }

  const sha256 = totalDigest([entry], new Map([[path, hash]]));

  const result = await target({
    action: { case: "poolCloneFinish", value: { token, head, sha256, branch: remote.branch, url: remote.url } },
  });

  if (!result.workspaceRef) throw new InvalidError("Update the worker image to clone repositories.");

  return result.workspaceRef;
}

/** The gateway owns SSH. Only the shallow Git pack and public checkout metadata cross the worker link. */
export async function clonePoolCheckout(core: GatewayCore, options: PoolCopy, head: string) {
  const { id, workerId, sourceWorkspaceId, projectId, revision, signal } = options;
  const store = core.workerPools.store;
  const row = await store.get(id);

  if (
    row.state !== "copying" ||
    row.worker_id !== workerId ||
    row.project_id !== projectId ||
    row.source_workspace_id !== sourceWorkspaceId ||
    row.git_head !== head ||
    row.revision !== revision ||
    row.include_changes ||
    options.includeChanges
  )
    throw new InvalidError("Review the remote commit before cloning.");

  await store.checkSource(projectId, sourceWorkspaceId);
  const key = await verifiedCheckout(store, projectId, head, revision, row.git_branch);

  const target = targetCall(
    core,
    { sourceRef: sourceWorkspaceId, targetRef: workerId, projectRef: projectId, poolRevision: revision },
    signal,
  );

  // Transfer manifests need the exact pack size before the worker reserves any files.
  // Unlink on open where possible so even a crash does not leave project data in the temp directory.
  const name = join(tmpdir(), "canopy-git-" + Bun.randomUUIDv7());
  const file = await open(name, "wx+", 0o600);
  let named = true;

  try {
    if (process.platform !== "win32") {
      await unlink(name);
      named = false;
    }

    await readGitRemote(key.remote, key.open(), signal, {
      head,
      write: async (chunk) => {
        signal.throwIfAborted();
        await file.writeFile(chunk);
      },
    });
    signal.throwIfAborted();

    try {
      return await forwardPack(file, target, id, head, key.remote);
    } catch (error) {
      await target({ action: { case: "cancel", value: id } }, AbortSignal.timeout(15000)).catch(() => {});
      throw error;
    }
  } finally {
    await file.close();

    if (named) await unlink(name);
  }
}
