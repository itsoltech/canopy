import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { Readable } from "node:stream";
import type { ResearchEvaluation } from "@canopy/contracts";
import { COPY_MANIFEST_BYTES, COPY_MAX_ENTRIES, copySafePath } from "@canopy/domain/workspace-copy";
import { processGovernor, runProcess } from "@canopy/process-governor";
import { gitReadArgv } from "../git/read-policy.ts";
import { executable } from "./process.ts";

const treeBytes = 512 * 1024 ** 2;
const blobBytes = 16 * 1024 ** 2;
export const commitId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const invalid = () => new Error("Cannot read the committed snapshot.");

function portablePath(path: string) {
  return copySafePath(path) && !/[\ufffd\p{Cf}<>"|?*]/u.test(path) && !/(?:^|\/)(?:\.git|git~\d+)(?:\/|$)/i.test(path);
}

interface SnapshotFile {
  path: string;
  oid: string;
  size: number;
  mode: number;
  replacement?: string;
}

function manifest(list: string, request: ResearchEvaluation, hashLength: number) {
  const paths = new Map<string, string>();
  const edits = new Map(request.files.map(({ path, content }) => [path, content]));
  const directories: string[] = [];
  const files: SnapshotFile[] = [];
  const regularMode = request.containerImage ? 0o644 : 0o600;
  const executableMode = request.containerImage ? 0o755 : 0o700;
  let bytes = 0;
  let finalBytes = 0;

  for (const row of list.split("\0")) {
    if (!row) continue;
    const match = /^(100644 blob|100755 blob|040000 tree) ([a-f0-9]+) +(-|\d+)\t(.+)$/u.exec(row);
    const [, kind, oid, length, path] = match ?? [];

    if (!kind || !oid || oid.length !== hashLength || !path || !portablePath(path)) throw invalid();
    const key = path.normalize().toLowerCase();

    if (paths.has(key) || paths.size >= COPY_MAX_ENTRIES) throw invalid();
    paths.set(key, path);

    if (kind === "040000 tree") {
      directories.push(path);
      continue;
    }

    const size = Number(length);
    bytes += size;

    if (!Number.isSafeInteger(size) || size > blobBytes || bytes > treeBytes) throw invalid();
    const file = { path, oid, size, mode: kind === "100755 blob" ? executableMode : regularMode };
    const replacement = edits.get(path);
    finalBytes += replacement === undefined ? size : Buffer.byteLength(replacement);
    files.push(replacement === undefined ? file : { ...file, replacement });
    edits.delete(path);
  }

  if (!files.some((file) => file.path === request.evaluator)) throw invalid();

  // Only exact matches can replace blobs. New paths cannot alias existing files or parent directories.
  for (const [path, content] of edits) {
    if (!portablePath(path)) throw invalid();
    let prefix = "";

    for (const part of path.split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      const key = prefix.normalize().toLowerCase();
      const existing = paths.get(key);

      if (existing && (existing !== prefix || prefix === path)) throw invalid();

      if (!existing) {
        paths.set(key, prefix);

        if (prefix !== path) directories.push(prefix);
      }
    }

    finalBytes += Buffer.byteLength(content);
  }

  if (paths.size > COPY_MAX_ENTRIES || finalBytes > treeBytes) throw invalid();

  return { directories, files, additions: edits };
}

// The private outer directory stays 0700. Inside a read-only bind the container UID must be able to read.
async function writeBlob(path: string, data: Buffer | string, mode: number) {
  await writeFile(path, data, { mode, flag: "wx" });

  if (mode & 0o004) await chmod(path, mode);
}

// Consume exactly the expected batch records. A short read, extra byte or different object fails the snapshot.
async function materialize(stdout: Readable, files: SnapshotFile[], tree: string, signal: AbortSignal) {
  let index = 0;
  let record = Buffer.alloc(0);
  let offset = 0;

  for await (const chunk of stdout) {
    if (!Buffer.isBuffer(chunk)) throw invalid();

    for (let cursor = 0; cursor < chunk.length;) {
      signal.throwIfAborted();
      const file = files[index];

      if (!file) throw invalid();
      const header = file.oid + " blob " + file.size + "\n";

      if (!offset) record = Buffer.alloc(header.length + file.size + 1);
      const copied = chunk.copy(record, offset, cursor);
      cursor += copied;
      offset += copied;

      if (offset < record.length) continue;

      if (record.at(-1) !== 10 || record.toString("utf8", 0, header.length) !== header) throw invalid();
      const data = record.subarray(header.length, -1);

      const digest = createHash(file.oid.length === 40 ? "sha1" : "sha256")
        .update("blob " + file.size + "\0")
        .update(data)
        .digest("hex");

      if (digest !== file.oid) throw invalid();
      await writeBlob(join(tree, file.path), file.replacement ?? data, file.mode);
      index++;
      offset = 0;
    }
  }

  if (index !== files.length) throw invalid();
}

/** Raw blobs bypass local hooks, smudge filters, export substitutions and working-tree encodings. */
async function readBlobs(
  git: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  files: SnapshotFile[],
  tree: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();

  const child = spawn(git, gitReadArgv(["cat-file", "--batch"]).slice(1), {
    cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });

  const closed = new Promise<number | null>((done) => {
    child.once("error", () => done(null));
    child.once("close", done);
  });

  const stop = () => {
    child.kill("SIGKILL");
  };

  signal.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", stop);

  try {
    child.stdin.end(files.map((file) => file.oid + "\n").join(""));
    await materialize(child.stdout, files, tree, signal);

    if ((await closed) !== 0) throw invalid();
  } catch (error) {
    stop();
    await closed;
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export async function snapshot(
  request: ResearchEvaluation,
  tree: string,
  environment: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  const root = resolve(request.workspace);

  if (!(await lstat(root)).isDirectory()) throw invalid();
  const cwd = await realpath(root);
  const marker = await lstat(join(cwd, ".git"));

  if (!marker.isDirectory() && !marker.isFile()) throw invalid();
  const git = executable("git", environment, cwd);

  const env = {
    ...environment,
    GIT_CEILING_DIRECTORIES: dirname(cwd),
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_ALLOW_PROTOCOL: "",
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
  };

  const read = async (args: string[]) => {
    const result = await runProcess(
      {
        argv: gitReadArgv(args, [], git),
        env,
        cwd,
        signal,
        maxBytes: COPY_MANIFEST_BYTES,
        timeoutMs: 30_000,
      },
      { kind: "git", signal },
    );

    if (result.code !== 0 || result.stderr) throw invalid();

    return result.stdout;
  };

  const top = await read(["rev-parse", "--show-toplevel"]);

  if (relative(cwd, await realpath(top.replace(/\r?\n$/, "")))) throw invalid();
  const revision = (await read(["rev-parse", "--verify", (request.revision || "HEAD") + "^{commit}"])).trim();

  if (!commitId.test(revision) || (request.revision && request.revision !== revision)) throw invalid();
  const list = await read(["ls-tree", "-rtzl", "--full-tree", revision]);
  const { directories, files, additions } = manifest(list, request, revision.length);

  for (const path of ["", ...directories]) {
    signal.throwIfAborted();
    const directory = join(tree, path);
    await mkdir(directory, { mode: 0o700 });

    if (request.containerImage) await chmod(directory, 0o755);
  }

  for (const [path, content] of additions) {
    signal.throwIfAborted();
    await writeBlob(join(tree, path), content, 0o644);
  }

  await processGovernor.run({ kind: "git", signal }, () => readBlobs(git, cwd, env, files, tree, signal));

  return revision;
}
