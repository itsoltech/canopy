import { create } from "@bufbuild/protobuf";
import {
  WorkspaceCopyEntrySchema,
  WorkspaceCopyManifestSchema,
  WorkspaceCopyPoolPreviewSchema,
  type WorkspaceCopyPoolSnapshot,
} from "@canopy/contracts";
import { COPY_MANIFEST_BYTES, COPY_MAX_ENTRIES, copyTotals } from "@canopy/domain/workspace-copy";
import { createHash } from "node:crypto";
import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { COPY_GIT_CONFIG } from "./git-metadata.ts";
import { checkPath, sensitive, sensitivePath } from "./pool-policy.ts";
import { mapLimit } from "./limit.ts";
import { POOL_FILE_BYTES, POOL_TREE_BYTES, poolGit, poolHead, stageHead, stale } from "./pool-git.ts";
import { checkedParent, checkedPath, copyError, within } from "./safety.ts";
import type { CopyScan, ScannedFile } from "./scan.ts";
import { readRange } from "./source-read.ts";
import { validateEntries } from "./target-files.ts";

const tooLarge = () => copyError("The project is too large to copy to this worker.");
const unsafeChanges = () => copyError("Commit or remove unsupported changes before copying local files.");

async function changes(root: string) {
  const status = await poolGit(root, [
    "status",
    "--porcelain=v1",
    "-z",
    "--no-renames",
    "--untracked-files=all",
    "--ignore-submodules=dirty",
  ]);

  const rows = status.split("\0").filter(Boolean);

  if (rows.length > COPY_MAX_ENTRIES) throw tooLarge();
  const untrackedFiles = rows.filter((row) => row.startsWith("?? ")).length;

  return { rows, changedFiles: rows.length - untrackedFiles, untrackedFiles };
}

async function requireCompleteIndex(root: string) {
  const index = await poolGit(root, ["ls-files", "-v", "-z"]);

  // Skip-worktree and assume-unchanged can hide local edits from status.
  if (index.split("\0").some((row) => row && !row.startsWith("H "))) throw unsafeChanges();
}

async function localFile(root: string, path: string) {
  const full = checkedPath(root, path);
  await checkedParent(root, full);
  const info = await lstat(full);

  if (!info.isFile() || info.nlink !== 1) throw unsafeChanges();

  if (info.size > POOL_FILE_BYTES) throw tooLarge();

  const data = await readRange(
    { root, path, size: info.size, dev: info.dev, ino: info.ino, mtime: info.mtimeMs },
    0,
    info.size,
  );

  if (data.length !== info.size) throw stale();

  return { data, mode: info.mode & 0o100 ? 0o755 : 0o644 };
}

/** Overlay only final working copies. Neither earlier staged bytes nor the source index leave this machine. */
async function overlay(root: string, rows: string[], stage?: string, paths?: Map<string, number>) {
  const hash = createHash("sha256");
  const excluded: string[] = [];
  const selected = new Map<string, string>();

  for (const row of rows) {
    const path = row.slice(3);
    checkPath(path);
    const status = row.slice(0, 2);

    if (!/^(?:\?\?|[ MAD][ MD])$/.test(status) || status === "DD" || selected.has(path)) throw unsafeChanges();
    selected.set(path, status);
  }

  const ignored = selected.size
    ? new Set(
        (
          await poolGit(root, ["check-ignore", "--no-index", "--stdin", "-z"], [...selected.keys()].join("\0") + "\0")
        ).split("\0"),
      )
    : new Set<string>();

  let total = 0;

  for (const [path, status] of selected) {
    hash.update(JSON.stringify([path, status]));

    if (sensitivePath(path) || ignored.has(path)) {
      excluded.push(path);
      hash.update("excluded");
      continue;
    }

    if (status.includes("D")) {
      paths?.delete(path);
      hash.update("deleted");
      continue;
    }

    const { mode, data } = await localFile(root, path);
    total += data.length;

    if (total > POOL_TREE_BYTES) throw tooLarge();

    if (sensitive(data.toString())) {
      excluded.push(path);
      hash.update("excluded");
      continue;
    }

    hash.update(JSON.stringify([mode, createHash("sha256").update(data).digest("hex")]));

    if (stage && paths) {
      const file = checkedPath(stage, path);
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, data, { mode: 0o600 });
      paths.set(path, mode);
    }
  }

  return { digest: hash.digest("hex"), excluded };
}

async function poolManifest(stage: string, paths: Map<string, number>, gitFiles: string[]): Promise<CopyScan> {
  const config = Buffer.from("[core]\n\tbare = false\n\tfilemode = true\n");
  const files = new Map<string, ScannedFile>();

  const entries = [
    create(WorkspaceCopyEntrySchema, {
      path: COPY_GIT_CONFIG,
      mode: 0o600,
      included: true,
      metadata: true,
      size: BigInt(config.length),
    }),
    create(WorkspaceCopyEntrySchema, {
      path: ".git/refs",
      mode: 0o700,
      included: true,
      metadata: true,
      directory: true,
    }),
  ];

  for (const path of gitFiles) paths.set(path, 0o600);
  let length = 512;
  entries.push(
    ...(await mapLimit([...paths], 8, async ([path, mode]) => {
      length += Buffer.byteLength(path) + 160;

      if (length > COPY_MANIFEST_BYTES) throw tooLarge();
      const info = await lstat(checkedPath(stage, path));

      if (!info.isFile() || info.nlink !== 1) throw stale();
      files.set(path, { root: stage, path, size: info.size, dev: info.dev, ino: info.ino, mtime: info.mtimeMs });

      return create(WorkspaceCopyEntrySchema, {
        path,
        mode,
        size: BigInt(info.size),
        included: true,
        metadata: path.startsWith(".git/"),
      });
    })),
  );
  const totals = copyTotals(entries);
  validateEntries(entries, totals.bytes);
  const manifest = create(WorkspaceCopyManifestSchema, { token: Bun.randomUUIDv7(), entries, ...totals });

  return { config, files, manifest };
}

export async function buildPoolSnapshot(request: WorkspaceCopyPoolSnapshot, stage: string) {
  const root = await realpath(request.rootPath);

  if (within(root, stage)) throw copyError("Choose a project outside the worker data directory.");
  const { head, branch } = await poolHead(root);

  if (request.includeChanges) await requireCompleteIndex(root);
  const { paths, gitFiles } = await stageHead(root, stage, head, branch);
  const { rows, changedFiles, untrackedFiles } = await changes(root);
  const local = request.includeChanges ? await overlay(root, rows, stage, paths) : undefined;

  const revision = createHash("sha256")
    .update(JSON.stringify([root, head, branch, request.includeChanges, local?.digest]))
    .digest("hex");

  if (request.expectedRevision && request.expectedRevision !== revision) throw stale();
  const scan = await poolManifest(stage, paths, gitFiles);

  if (local) {
    await requireCompleteIndex(root);

    if ((await overlay(root, (await changes(root)).rows)).digest !== local.digest) throw stale();
  }

  const after = await poolHead(root);

  if (after.head !== head || after.branch !== branch) throw stale();

  const poolPreview = create(WorkspaceCopyPoolPreviewSchema, {
    revision,
    head,
    branch,
    changedFiles,
    untrackedFiles,
    excluded: local?.excluded ?? [],
  });

  return { scan, poolPreview };
}
