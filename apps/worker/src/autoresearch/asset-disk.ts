import { dlopen } from "bun:ffi";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, realpathSync, writeSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import type { ResearchAsset } from "@canopy/domain/autoresearch";
import { unixSkillDirectory } from "../agent-environment/skill-directory-unix.ts";
import { windowsSkillDirectory } from "../agent-environment/skill-directory-windows.ts";
import { directoryCString } from "../files/directory-handle-unix.ts";
import { exactLocation, type FileMutation } from "../files/file-mutation.ts";
import { openFileMutation } from "../files/file-mutation-open.ts";
import { stageFile } from "../files/staged-file.ts";
import { isWithin } from "../git/worktrees.ts";
import { descriptorPath } from "../images/descriptor-path.ts";
import { pathParts } from "../images/export-root.ts";
import { maxAssetBytes } from "./asset-request.ts";

export const unavailable = () => new Error("Research file unavailable.");

export function workspaceRoot(workspace: string, dataDir: string) {
  const root = resolve(workspace);
  const data = realpathSync.native(dataDir);

  if (
    !exactLocation(realpathSync.native(root), root) ||
    !lstatSync(root).isDirectory() ||
    isWithin(root, data) ||
    (isWithin(data, root) && !isWithin(join(data, "worktrees"), root)) ||
    pathParts(root).some((part) => /^(?:\.git|thread-secrets)$/i.test(part))
  )
    throw unavailable();

  return root;
}

function privateDirectory(parent: string, name: string, create: boolean) {
  const path = join(parent, name);

  if (!lstatSync(path, { throwIfNoEntry: false })) {
    if (!create) return;
    mkdirSync(path, { mode: 0o700 });
  }

  const stat = lstatSync(path);

  if (!stat.isDirectory() || (process.platform !== "win32" && (stat.uid !== process.getuid?.() || stat.mode & 0o077)))
    throw unavailable();

  return path;
}

export function storeDirectory(dataDir: string, scope: string): string;
export function storeDirectory(dataDir: string, scope: string, create: false): string | undefined;
export function storeDirectory(dataDir: string, scope: string, create = true) {
  const root = privateDirectory(realpathSync.native(dataDir), "autoresearch-files-v1", create);

  return root && privateDirectory(root, scope.toLowerCase(), create);
}

// Walk the literal path before opening it. Missing optional outputs are distinct from links or special files.
export function regularEntry(root: string, path: string) {
  const parts = path.split("/");
  let current = root;

  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false, bigint: true });

    if (!stat) return;

    if (index === parts.length - 1) {
      if (!stat.isFile() || stat.nlink !== 1n || stat.size > BigInt(maxAssetBytes)) throw unavailable();

      return stat;
    }

    if (!stat.isDirectory()) throw unavailable();
  }

  throw unavailable();
}

export function writeAll(fd: number, bytes: Uint8Array) {
  for (let offset = 0; offset < bytes.length;) {
    const written = writeSync(fd, bytes, offset, bytes.length - offset);

    if (!written) throw unavailable();
    offset += written;
  }
}

// A long local copy must stay cancellable and leave the worker link responsive.
export async function hashFile(file: FileMutation, size: number, signal: AbortSignal, target?: number) {
  if (file.stat().size !== size || size > maxAssetBytes) throw unavailable();
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(Math.min(1024 ** 2, size + 1));
  let nextYield = 4 * 1024 ** 2;

  for (let offset = 0; offset < size;) {
    signal.throwIfAborted();
    const chunk = buffer.subarray(0, Math.min(buffer.length, size - offset));
    const count = file.read(chunk, offset);

    if (!count) throw unavailable();
    const bytes = chunk.subarray(0, count);
    hash.update(bytes);

    if (target !== undefined) writeAll(target, bytes);
    offset += count;

    if (offset >= nextYield) {
      await Bun.sleep(0);
      nextYield = offset + 4 * 1024 ** 2;
    }
  }

  if (file.read(buffer.subarray(0, 1), size)) throw unavailable();
  file.verify();
  signal.throwIfAborted();

  return hash.digest("hex");
}

export async function copyAsset(store: string, asset: ResearchAsset, target: number, signal: AbortSignal) {
  const file = openFileMutation(join(store, asset.digest), "read", [store]);

  try {
    if ((await hashFile(file, asset.bytes, signal, target)) !== asset.digest) throw unavailable();
  } finally {
    file.close();
  }
}

const linux = () =>
  dlopen("libc.so.6", {
    linkat: { args: ["i32", "cstring", "i32", "cstring", "i32"], returns: "i32" },
  });

let library: ReturnType<typeof linux> | undefined;

// Where available, write an unnamed inode. A workspace writer cannot replace its name before publication.
function anonymousTarget(parent: number, name: string) {
  let fd: number;

  try {
    const temporary = constants.O_DIRECTORY | 0x400000; // O_TMPFILE
    fd = openSync(`/proc/self/fd/${parent}`, temporary | constants.O_WRONLY, 0o600);
  } catch (error) {
    if (error instanceof Error && "code" in error && ["EOPNOTSUPP", "EINVAL", "EISDIR"].includes(String(error.code)))
      return;
    throw error;
  }

  return {
    fd,
    publish() {
      const { linkat } = (library ??= linux()).symbols;

      // AT_FDCWD and AT_SYMLINK_FOLLOW apply only to our source fd. linkat never replaces a destination.
      if (linkat(-100, directoryCString(`/proc/self/fd/${fd}`), parent, directoryCString(name), 0x400) !== 0)
        throw unavailable();
    },
  };
}

/** Pin the destination down to the last parent across the entire copy, including on another volume. */
export async function restoreAsset(
  workspace: string,
  experiment: string,
  store: string,
  asset: ResearchAsset,
  signal: AbortSignal,
) {
  if (regularEntry(store, asset.digest)?.size !== BigInt(asset.bytes)) throw unavailable();
  const open = process.platform === "win32" ? windowsSkillDirectory : unixSkillDirectory;
  let parent = open(parse(workspace).root);
  const pins = [parent];
  const parts = asset.path.split("/");
  const name = parts.pop();
  const temp = ".canopy-research-" + crypto.randomUUID();

  const verify = () => {
    if (parent.fd !== undefined && !exactLocation(descriptorPath(parent.fd), parent.path)) throw unavailable();
  };

  try {
    for (const part of pathParts(workspace)) {
      parent = parent.child(part);
      pins.push(parent);
    }

    for (const part of [".canopy-research", experiment, ...parts]) {
      verify();
      parent = parent.child(part, true);
      pins.push(parent);
    }

    verify();

    if (!name || parent.entry(name)) throw unavailable();

    const anonymous =
      process.platform === "linux" && parent.fd !== undefined ? anonymousTarget(parent.fd, name) : undefined;

    if (anonymous) {
      try {
        await copyAsset(store, asset, anonymous.fd, signal);
        verify();
        signal.throwIfAborted();
        anonymous.publish();
      } finally {
        closeSync(anonymous.fd);
      }

      return;
    }

    // Named staging needs a private directory on the destination volume.
    if (parent.fd !== undefined) {
      const directory = fstatSync(parent.fd);

      if (directory.uid !== process.getuid?.() || directory.mode & 0o077) throw unavailable();
    }

    const staged = stageFile(parent, temp, name, false, unavailable);

    try {
      try {
        await copyAsset(store, asset, staged.fd, signal);
        const info = fstatSync(staged.fd, { bigint: true });

        const current = lstatSync(join(parent.path, temp), { bigint: true });

        if (
          !current.isFile() ||
          info.nlink !== 1n ||
          info.dev !== current.dev ||
          info.ino !== current.ino ||
          info.size !== BigInt(asset.bytes)
        )
          throw unavailable();
      } finally {
        closeSync(staged.fd);
      }

      verify();
      signal.throwIfAborted();
      staged.publish();
    } catch (error) {
      staged.discard();
      throw error;
    }
  } finally {
    for (const pin of pins.reverse()) pin.close();
  }
}
