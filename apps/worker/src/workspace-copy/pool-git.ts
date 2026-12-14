import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { COPY_MANIFEST_BYTES, COPY_MAX_ENTRIES } from "@canopy/domain/workspace-copy";
import { runProcess } from "@canopy/process-governor";
import { gitReadArgv, gitReadEnv, runGitScan } from "../git/read-policy.ts";
import { checkPath, committedSecret, committedSecretPath, sensitive } from "./pool-policy.ts";
import { copyError } from "./safety.ts";
import { mapLimit } from "./limit.ts";

// Bound the source's scratch space and the size of each local credential scan.
export const POOL_FILE_BYTES = 16 * 1024 ** 2;
export const POOL_TREE_BYTES = 512 * 1024 ** 2;

const unsafeHead = () => copyError("The current commit may contain credentials. Remove them before copying.");
export const stale = () => copyError("The project changed. Review the files again.");
const unsupported = () => copyError("Choose a Git checkout with a commit and regular files only.");

export async function poolGit(cwd: string, args: string[], input?: string, isolated = false) {
  const executable = Bun.which(process.platform === "win32" ? "git.exe" : "git");

  if (!executable) throw unsupported();
  const env: NodeJS.ProcessEnv = gitReadEnv();

  // Never inherit a different index, object database, worktree or command-line config.
  for (const key of Object.keys(env))
    if (
      /^GIT_/i.test(key) &&
      ![
        "GIT_TERMINAL_PROMPT",
        "GIT_OPTIONAL_LOCKS",
        "GIT_NO_REPLACE_OBJECTS",
        "GIT_NO_LAZY_FETCH",
        "GIT_ALLOW_PROTOCOL",
        "GIT_CONFIG_GLOBAL",
        "GIT_CONFIG_SYSTEM",
        "GIT_CONFIG_NOSYSTEM",
      ].includes(key)
    )
      delete env[key];

  if (isolated) {
    env["GIT_CONFIG_NOSYSTEM"] = "1";
    delete env["GIT_CONFIG_SYSTEM"];
    env["GIT_CONFIG_GLOBAL"] = process.platform === "win32" ? "NUL" : "/dev/null";
    env["GIT_ATTR_NOSYSTEM"] = "1";
    env["GIT_DIR"] = join(cwd, ".git");
    env["GIT_WORK_TREE"] = cwd;
  }

  const run = args[0] === "status" ? runGitScan : runProcess;
  const options = ["-c", "maintenance.auto=false", "-c", "core.untrackedCache=false"];

  if (isolated) options.push("-c", "core.attributesFile=" + env["GIT_CONFIG_GLOBAL"]);

  const result = await run(
    {
      cwd,
      env,
      argv: gitReadArgv(args, options, executable),
      timeoutMs: 45_000,
      maxBytes: COPY_MANIFEST_BYTES,
      ...(input !== undefined && { input }),
    },
    { kind: "git" },
  );

  if ((result.code !== 0 && !(args[0] === "check-ignore" && result.code === 1)) || result.stderr) throw unsupported();

  return result.stdout;
}

export async function poolHead(root: string) {
  const top = await poolGit(root, ["rev-parse", "--show-toplevel"]);

  if ((await realpath(top.trimEnd())) !== root) throw unsupported();
  const head = (await poolGit(root, ["rev-parse", "--verify", "HEAD^{commit}"])).trim();
  const branch = (await poolGit(root, ["branch", "--show-current"])).trimEnd();

  if (!/^[a-f0-9]{40}$/.test(head)) throw unsupported();

  if (branch) checkPath(branch);

  return { head, branch };
}

type Source = "snapshot" | "remote";

export async function treeObjects(root: string, head: string, source: Source) {
  const git = (args: string[]) => poolGit(root, args, undefined, source === "remote");
  const tree = (await git(["rev-parse", head + "^{tree}"])).trim();

  if (!/^[a-f0-9]{40}$/.test(tree)) throw unsupported();
  const objects = new Set([head, tree]);
  const files = new Map<string, { oid: string; mode: number }>();
  const paths = new Set<string>();
  const list = await git(["ls-tree", "-rtzl", head]);
  let bytes = 0;

  for (const row of list.split("\0").filter(Boolean)) {
    const match = /^(100644|100755|040000) (?:blob|tree) ([a-f0-9]{40}) +(-|\d+)\t(.+)$/u.exec(row);

    if (!match) throw unsupported();
    const [, mode, oid, size, path] = match;

    if (!path || !oid) throw unsupported();
    checkPath(path);

    if (source === "snapshot" && mode !== "040000" && committedSecretPath(path)) throw unsafeHead();
    const key = path.normalize().toLowerCase();

    if (paths.has(key) || paths.size >= COPY_MAX_ENTRIES) throw unsupported();
    paths.add(key);
    objects.add(oid);

    if (mode === "040000") continue;
    bytes += Number(size);

    if (!Number.isSafeInteger(bytes) || Number(size) > POOL_FILE_BYTES || bytes > POOL_TREE_BYTES)
      throw copyError("Choose a project under 512 MB with files up to 16 MB.");
    files.set(path, { oid, mode: mode === "100755" ? 0o755 : 0o644 });
  }

  return { objects, files };
}

/** Pack an explicit list of objects. A normal bundle would disclose earlier commits, including deleted secrets. */
export async function stageHead(root: string, stage: string, head: string, branch: string) {
  const tree = await treeObjects(root, head, "snapshot");
  const metadata = join(stage, ".git");
  const pack = join(metadata, "objects", "pack", "pack");
  await mkdir(join(metadata, "objects", "pack"), { recursive: true });
  await mkdir(join(metadata, "refs", "heads"), { recursive: true });

  const digest = (
    await poolGit(
      root,
      ["pack-objects", "--quiet", "--no-reuse-object", "--no-reuse-delta", "--threads=1", pack],
      [...tree.objects].join("\n") + "\n",
    )
  ).trim();

  if (!/^[a-f0-9]{40}$/.test(digest)) throw unsupported();
  await writeFile(join(metadata, "shallow"), head + "\n");
  await writeFile(join(metadata, "HEAD"), head + "\n");
  const git = (args: string[]) => poolGit(stage, args, undefined, true);

  if (branch) {
    await git(["update-ref", "refs/heads/" + branch, head]);
    await git(["symbolic-ref", "HEAD", "refs/heads/" + branch]);
  }

  // HEAD includes its own author, message and optional signature. Reject extra headers (including embedded tags).
  const commit = await git(["cat-file", "commit", head]);
  const headers = commit.slice(0, commit.indexOf("\n\n"));

  if (
    commit.includes("\ufffd") ||
    commit.includes("\0") ||
    sensitive(commit) ||
    headers.split("\n").some((line) => !/^(?:tree |parent |author |committer |gpgsig | )/.test(line))
  )
    throw unsafeHead();

  const paths = await checkoutPoolTree(stage, head, tree, "snapshot");

  const gitFiles = [
    ".git/index",
    ".git/shallow",
    ".git/HEAD",
    ...["pack", "idx"].map((ext) => `.git/objects/pack/pack-${digest}.${ext}`),
  ];

  if (branch) gitFiles.push(".git/refs/heads/" + branch);

  return { paths, gitFiles };
}

/** Before checkout, prove the pack contains exactly one commit and the trees and blobs of its snapshot. */
export async function checkoutPoolTree(
  stage: string,
  head: string,
  { objects, files }: Awaited<ReturnType<typeof treeObjects>>,
  source: Source,
) {
  const git = (args: string[]) => poolGit(stage, args, undefined, true);
  const packed = await git(["cat-file", "--batch-all-objects", "--batch-check=%(objectname)"]);

  for (const oid of packed.trim().split("\n")) if (!objects.delete(oid)) throw unsupported();

  if (objects.size) throw unsupported();
  await git(["fsck", "--full", "--strict", "--no-reflogs"]);
  await git(["read-tree", head]);
  await git(["checkout-index", "-a"]);

  if (
    source === "snapshot" &&
    files.size &&
    (await poolGit(stage, ["check-ignore", "--no-index", "--stdin", "-z"], [...files.keys()].join("\0") + "\0", true))
  )
    throw copyError("The current commit contains ignored files. Remove them before copying.");
  await mapLimit([...files], 4, async ([path, { oid }]) => {
    const data = await readFile(join(stage, path));

    // The scan must cover the exact blob in the pack, including when attributes transform checkout bytes.
    if (
      createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex") !== oid ||
      data.toString("utf8", 0, 42).startsWith("version https://git-lfs.github.com/spec/")
    )
      throw unsupported();

    if (source === "snapshot" && committedSecret(path, data.toString())) throw unsafeHead();
  });

  return new Map([...files].map(([path, value]) => [path, value.mode]));
}
