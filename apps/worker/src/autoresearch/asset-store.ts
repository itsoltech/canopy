import { closeSync, constants, fstatSync, openSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ResearchEvaluation } from "@canopy/contracts";
import type { ResearchAsset, ResearchTransfer, ResearchTransferResult } from "@canopy/domain/autoresearch";
import { openFileMutation } from "../files/file-mutation-open.ts";
import { readPinnedRange } from "../files/thread-files.ts";
import { CommandError, type CommandOutput } from "../runtime/host-types.ts";
import {
  hashFile,
  regularEntry,
  restoreAsset,
  storeDirectory,
  unavailable,
  workspaceRoot,
  writeAll,
} from "./asset-disk.ts";
import { chunkBytes } from "./asset-request.ts";
import { removeScenario } from "./scenario.ts";

type Content = Pick<ResearchAsset, "digest" | "bytes">;

const pending = new Map<string, Promise<void>>();
const verified = new Map<string, string>();

async function exclusive<T>(key: string, signal: AbortSignal, run: () => Promise<T>) {
  const wait = pending.get(key);
  const next = Promise.withResolvers<void>();
  pending.set(key, next.promise);

  try {
    await wait;
    signal.throwIfAborted();

    return await run();
  } finally {
    next.resolve();

    if (pending.get(key) === next.promise) pending.delete(key);
  }
}

// A read after a restart or a disk change rechecks the digest once, even across many small requests.
async function checkedFile(store: string, { digest, bytes }: Content, signal: AbortSignal) {
  const path = join(store, digest);
  const file = openFileMutation(path, "read", [store]);

  try {
    const stat = file.stat();
    const version = stat.id + ":" + stat.version;

    if (stat.size !== bytes) throw unavailable();

    if (verified.get(path) !== version) {
      if ((await hashFile(file, bytes, signal)) !== digest) throw unavailable();

      if (verified.size >= 256) verified.clear();
      verified.set(path, version);
    }

    return file;
  } catch (error) {
    file.close();
    throw error;
  }
}

function partial({ digest, bytes }: Content) {
  return `${digest}.${bytes}.part`;
}

// Only complete, verified files have a digest as their name. Keep partial uploads across worker restarts.
async function seal(store: string, content: Content, signal: AbortSignal) {
  const stage = join(store, partial(content));
  const file = openFileMutation(stage, "read", [store]);
  let digest;

  try {
    digest = await hashFile(file, content.bytes, signal);
  } finally {
    file.close();
  }

  if (digest !== content.digest) {
    rmSync(stage);
    throw unavailable();
  }

  renameSync(stage, join(store, digest));
}

async function probe(store: string, content: Content, signal: AbortSignal) {
  if (regularEntry(store, content.digest)) {
    const file = await checkedFile(store, content, signal);
    file.close();

    return content.bytes;
  }

  const part = regularEntry(store, partial(content));

  if (!part) return content.bytes ? 0 : -1;
  const offset = Number(part.size);

  if (offset > content.bytes) throw unavailable();

  // A disconnect may have interrupted verification of the final chunk.
  if (offset === content.bytes) await seal(store, content, signal);

  return offset;
}

async function write(store: string, content: Content, offset: number, chunk: Uint8Array, signal: AbortSignal) {
  if (regularEntry(store, content.digest)) throw unavailable();
  const temp = partial(content);
  const current = regularEntry(store, temp);

  if (Number(current?.size ?? 0n) !== offset) throw unavailable();

  const flags =
    constants.O_WRONLY |
    constants.O_APPEND |
    (constants.O_NOFOLLOW ?? 0) |
    (constants.O_NONBLOCK ?? 0) |
    (current ? 0 : constants.O_CREAT | constants.O_EXCL);

  const fd = openSync(join(store, temp), flags, 0o600);

  try {
    const file = fstatSync(fd, { bigint: true });

    if (
      !file.isFile() ||
      file.nlink !== 1n ||
      file.size !== BigInt(offset) ||
      (current && (file.ino !== current.ino || file.dev !== current.dev))
    )
      throw unavailable();
    writeAll(fd, chunk);
  } finally {
    closeSync(fd);
  }

  const end = offset + chunk.length;

  if (end === content.bytes) await seal(store, content, signal);

  return end;
}

export async function publishAsset(
  store: string,
  root: string,
  path: string,
  signal: AbortSignal,
): Promise<ResearchAsset> {
  const entry = regularEntry(root, path);

  if (!entry) throw unavailable();
  const source = openFileMutation(join(root, path), "read", [root]);
  const bytes = Number(entry.size);
  const stage = join(store, crypto.randomUUID() + ".tmp");

  try {
    const target = openSync(stage, "wx", 0o600);
    let digest;

    try {
      digest = await hashFile(source, bytes, signal, target);
    } finally {
      closeSync(target);
    }

    const destination = join(store, digest);
    const asset = { path, digest, bytes };

    await exclusive(destination, signal, async () => {
      if (regularEntry(store, digest)) {
        const file = await checkedFile(store, asset, signal);
        file.close();
      } else renameSync(stage, destination);
      rmSync(join(store, partial(asset)), { force: true });
    });

    return asset;
  } finally {
    source.close();
    rmSync(stage, { force: true });
  }
}

function reply(result: ResearchTransferResult, transferChunk: Uint8Array = new Uint8Array()): CommandOutput {
  return { researchEvaluation: { transferJson: JSON.stringify(result), transferChunk } };
}

function unlinkAsset(store: string, name: string, bytes: number, complete: boolean) {
  if (!regularEntry(store, name)) return;
  const file = openFileMutation(join(store, name), "delete", [store]);

  try {
    const size = file.stat().size;

    if (complete ? size !== bytes : size > bytes) throw unavailable();
    file.verify();
    file.delete();
  } finally {
    file.close();
  }
}

// Synchronous on the admitting link. A late cleanup must never outlive a reconnect
// and remove a newly published version of the same content.
export function removeAsset(dataDir: string, { scope, digest, bytes }: ResearchTransfer): CommandOutput {
  try {
    if (!digest || bytes === undefined) throw unavailable();
    const store = storeDirectory(dataDir, scope, false);

    if (store) {
      const path = join(store, digest);

      if (pending.has(path)) throw unavailable();
      unlinkAsset(store, digest, bytes, true);
      verified.delete(path);
      unlinkAsset(store, partial({ digest, bytes }), bytes, false);
    }

    return reply({ digest, bytes, offset: -1 });
  } catch {
    throw new CommandError("AUTORESEARCH_TRANSFER", "The worker couldn’t remove the saved research file.", false);
  }
}

export async function executeTransfer(
  request: ResearchEvaluation,
  signal: AbortSignal,
  dataDir: string,
  operation: ResearchTransfer,
) {
  const { scope, verb, path, digest, bytes, offset = 0 } = operation;

  if (verb === "removeScenario" && digest) {
    await removeScenario(request, dataDir, digest, signal);

    return reply({ digest, bytes: 0, offset: -1 });
  }

  try {
    const workspace = workspaceRoot(request.workspace, dataDir);
    const store = storeDirectory(dataDir, scope);

    if (verb === "publish" && path) {
      const file = await publishAsset(store, workspace, path, signal);

      return reply({ digest: file.digest, bytes: file.bytes, offset: file.bytes });
    }

    if (!digest || bytes === undefined) throw unavailable();
    const content = { digest, bytes };

    if (verb === "restore" && path) {
      await restoreAsset(workspace, request.experimentId, store, { ...content, path }, signal);

      return reply({ ...content, offset: bytes });
    }

    return await exclusive(join(store, digest), signal, async () => {
      if (verb === "probe") return reply({ ...content, offset: await probe(store, content, signal) });

      if (verb === "write") {
        const end = await write(store, content, offset, request.transferChunk, signal);

        return reply({ ...content, offset: end });
      }

      if (verb !== "read" || offset >= content.bytes) throw unavailable();
      const file = await checkedFile(store, content, signal);

      try {
        const chunk = readPinnedRange(file, offset, Math.min(chunkBytes, content.bytes - offset));

        return reply({ ...content, offset: offset + chunk.length }, chunk);
      } finally {
        file.close();
      }
    });
  } catch {
    throw new CommandError(
      "AUTORESEARCH_TRANSFER",
      "Check the selected files, available disk space and destination. Existing files cannot be replaced.",
      false,
    );
  }
}
