import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { isIPv4, isIPv6 } from "node:net";
import { dirname, join } from "node:path";
import type { WorkspaceCopyPoolCloneFinish, WorkspaceCopyPrepare } from "@canopy/contracts";
import { COPY_MAX_ENTRIES } from "@canopy/domain/workspace-copy";
import { checkoutPoolTree, poolGit, POOL_TREE_BYTES, treeObjects } from "./pool-git.ts";
import { checkPath, sensitive } from "./pool-policy.ts";
import { copyError, readHandle } from "./safety.ts";
import { hashFile } from "./source-read.ts";
import { syncCheckout } from "./target-files.ts";

export const CLONE_PACK = "canopy-clone.pack";

const invalidPack = () => copyError("The Git pack does not match the selected commit. Retry the clone.");

/** A normal workspace copy always includes Git metadata, even if it tracks a file with this name. */
export function poolCloneSelection({ entries, bytes, name }: WorkspaceCopyPrepare) {
  const [entry] = entries;

  if (entries.length !== 1 || entry?.path !== CLONE_PACK) return false;

  if (
    name !== "project" ||
    entry.mode !== 0o600 ||
    entry.directory ||
    entry.symlink ||
    entry.blocked ||
    entry.ignored ||
    entry.secret ||
    entry.size !== bytes ||
    bytes < 32n ||
    bytes > POOL_TREE_BYTES
  )
    throw invalidPack();

  return true;
}

function validHost(host: string) {
  if (host.startsWith("[")) return isIPv6(host.slice(1, -1));

  if (/^[0-9.]+$/.test(host)) return isIPv4(host);

  return host.length <= 253 && host.split(".").every((s) => /^[\da-z](?:[\da-z-]{0,61}[\da-z])?$/i.test(s));
}

/** Only the public SSH address is persisted. Never accept passwords, escapes, options or helper transports. */
function publicOrigin(url: string) {
  if (url.length > 2048) return false;
  const absolute = url.startsWith("ssh://");

  const parsed = absolute
    ? /^ssh:\/\/git@(\[[\da-fA-F:.]+\]|[\w.-]+)(?::([1-9]\d{0,4}))?\/(.+)\.git$/.exec(url)
    : /^git@(\[[\da-fA-F:.]+\]|[\w.-]+):(.+)\.git$/.exec(url);

  const host = parsed?.[1];
  const repo = parsed?.[absolute ? 3 : 2];

  if (!host || !repo || !repo.includes("/") || repo.includes("..") || (absolute && Number(parsed?.[2]) > 65535))
    return false;

  return (
    validHost(host) &&
    !sensitive(host + "/" + repo) &&
    repo.split("/").every((part) => /^\w[\w.-]{0,254}$/.test(part) && !part.endsWith("."))
  );
}

async function inspectPack(stage: string, expected: string) {
  const names = await readdir(stage);

  if (names.length !== 1 || names[0] !== CLONE_PACK) throw invalidPack();
  const { handle, info } = await readHandle(stage, CLONE_PACK);

  try {
    if (info.nlink !== 1 || info.size < 32 || info.size > POOL_TREE_BYTES) throw invalidPack();
    const header = Buffer.alloc(12);
    const trailer = Buffer.alloc(20);

    if (
      (await handle.read(header, 0, 12, 0)).bytesRead !== 12 ||
      (await handle.read(trailer, 0, 20, info.size - 20)).bytesRead !== 20 ||
      header.toString("ascii", 0, 4) !== "PACK" ||
      ![2, 3].includes(header.readUInt32BE(4))
    )
      throw invalidPack();
    const count = header.readUInt32BE(8);

    // One commit, the root tree, and at most one object per path.
    if (count < 2 || count > COPY_MAX_ENTRIES + 2) throw invalidPack();
    const { dev, ino, size, mtimeMs } = info;
    const actual = await hashFile({ root: stage, path: CLONE_PACK, dev, ino, size, mtime: mtimeMs });

    if (actual !== expected) throw invalidPack();

    return { count, digest: trailer.toString("hex") };
  } finally {
    await handle.close();
  }
}

/** Build only in the reserved, private stage. Git never receives a repository URL or a network credential. */
export async function checkoutPoolClone(
  stage: string,
  { head, branch, url }: WorkspaceCopyPoolCloneFinish,
  expected: string,
) {
  if (!/^[\da-f]{40}$/.test(head) || !publicOrigin(url)) throw invalidPack();
  checkPath(branch);

  if (branch.length > 255 || !/^\w[\w.+/-]*$/.test(branch)) throw invalidPack();

  const { count, digest } = await inspectPack(stage, expected);
  const metadata = join(stage, ".git");
  const pack = `.git/objects/pack/pack-${digest}`;
  const ref = "refs/heads/" + branch;
  const git = (args: string[]) => poolGit(stage, args, undefined, true);
  await mkdir(metadata, { mode: 0o700 });
  await mkdir(join(metadata, "objects", "pack"), { recursive: true });
  await mkdir(join(metadata, "refs"));
  await writeFile(join(metadata, "HEAD"), head + "\n");
  await writeFile(join(metadata, "shallow"), head + "\n");
  await rename(join(stage, CLONE_PACK), join(stage, pack + ".pack"));

  // Without --fix-thin there is no way to import a missing delta base from another repository.
  const indexed = await git(["index-pack", "--threads=1", "--no-rev-index", "--fsck-objects", pack + ".pack"]);

  if (indexed.trim() !== digest || (await git(["cat-file", "-t", head])).trim() !== "commit") throw invalidPack();
  await git(["check-ref-format", "--branch", branch]);

  const tree = await treeObjects(stage, head, "remote");

  if (tree.objects.size !== count) throw invalidPack();
  const files = await checkoutPoolTree(stage, head, tree, "remote");
  await mkdir(join(metadata, dirname(ref)), { recursive: true });
  await writeFile(join(metadata, ref), head + "\n");
  await writeFile(join(metadata, "HEAD"), "ref: " + ref + "\n");
  await writeFile(
    join(metadata, "config"),
    `[core]\n\tbare = false\n\tfilemode = true\n[remote "origin"]\n\turl = ${url}\n`,
  );

  await syncCheckout(
    stage,
    new Set([
      ...files.keys(),
      ".git/HEAD",
      ".git/config",
      ".git/shallow",
      ".git/index",
      ".git/" + ref,
      pack + ".pack",
      pack + ".idx",
    ]),
  );
}
