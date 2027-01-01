import { Database } from "bun:sqlite";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { StorageSampler, type ScratchFolder } from "@canopy/logs/storage";

type ThreadEvidence = "open_work" | "purged" | "recorded" | "unknown";

async function regularFile(path: string, optional = false) {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    return optional && error instanceof Error && "code" in error && error.code === "ENOENT";
  }
}

/** A local thread ID match is evidence for review only. Forks can still share this cwd. */
async function journalEvidence(directory: string, folders: readonly ScratchFolder[]) {
  const path = join(directory, "journal.db");
  const matches = new Map<string, ThreadEvidence>();

  if (!folders.length || !(await regularFile(path))) return matches;

  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (!(await regularFile(path + suffix, true))) return matches;
  }

  const db = new Database(path, { readonly: true, strict: true });

  try {
    db.exec("PRAGMA trusted_schema = OFF");

    const lookup = db.query<{ evidence: ThreadEvidence }, [string]>(`
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM open_turns WHERE thread_id=?1)
          OR EXISTS (SELECT 1 FROM background_tasks WHERE thread_id=?1) THEN 'open_work'
        WHEN EXISTS (SELECT 1 FROM storage_cleanup WHERE thread_id=?1) THEN 'purged'
        WHEN EXISTS (SELECT 1 FROM thread_seq WHERE thread_id=?1) THEN 'recorded'
        ELSE 'unknown' END AS evidence`);

    db.transaction(() => {
      for (const { threadId } of folders) {
        const row = lookup.get(threadId);

        if (row) matches.set(threadId, row.evidence);
      }
    })();

    return matches;
  } finally {
    db.close();
  }
}

/** Explicit, machine-local review. This operation never contacts the gateway or changes any folder. */
export async function inspectScratch(dataDir: string) {
  const directory = resolve(dataDir);

  if (relative(directory, await realpath(directory)) || !(await lstat(directory)).isDirectory())
    throw new Error("Expected a worker data directory without links.");

  const path = join(directory, "scratch");
  const inventory: ScratchFolder[] = [];
  const override = Bun.env["CANOPY_WORKTREES_ROOT"];

  const sampler = new StorageSampler({
    roots: [],
    scratch: { path, inventory },
    excluded: override ? [override] : [],
  });

  const snapshot = await sampler.refresh();
  const matches = await journalEvidence(directory, inventory).catch(() => undefined);

  return {
    status: snapshot.status,
    folders: inventory
      .sort((a, b) => Number(b.bytes - a.bytes))
      .map(({ ownerId, threadId, bytes, skippedProject }) => ({
        ownerId,
        threadId,
        originalThread: matches?.get(threadId) ?? "unavailable",
        bytes: String(bytes),
        skippedProject,
        folder: pathToFileURL(join(path, ownerId, threadId)).href,
      })),
  };
}

export async function reviewScratch(args: readonly string[]): Promise<number> {
  const directory = args[1];

  if (args.length !== 2 || args[0] !== "--data-dir" || !directory || !isAbsolute(directory)) {
    console.error("Usage: canopy-worker scratch --data-dir ABSOLUTE_PATH");

    return 64;
  }

  try {
    const report = await inspectScratch(directory);
    console.info(JSON.stringify(report, null, 2));

    if (report.status !== "ready") console.error("The scan is incomplete. Check the folders on this worker.");
    console.error("Forks and side threads can share a folder after the original thread is gone.");
    console.error("Check all threads and back up your files before moving a folder to the trash.");

    return report.status === "ready" ? 0 : 1;
  } catch {
    console.error("Could not inspect scratch folders. Check the data directory and its permissions.");

    return 1;
  }
}
