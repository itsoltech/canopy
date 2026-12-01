import { constants as sqlite, Database } from "bun:sqlite";
import { constants, copyFileSync, lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { regularFile } from "./files.ts";

function stamp(path: string) {
  const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });

  if (file && !file.isFile()) throw new Error("The gateway database path must be a regular file.");

  return file && [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join("/");
}

function recoveryCopy<A>(path: string, suffix: "-wal" | "-journal", read: (db: Database) => A) {
  const directory = mkdtempSync(join(tmpdir(), "canopy-sqlite-probe-"));

  try {
    const dataStamp = stamp(path);
    const journalStamp = stamp(path + suffix);
    const copy = join(directory, "snapshot");
    copyFileSync(path, copy, constants.COPYFILE_FICLONE);
    copyFileSync(path + suffix, copy + suffix, constants.COPYFILE_FICLONE);

    if (dataStamp !== stamp(path) || journalStamp !== stamp(path + suffix))
      throw new Error("The interrupted SQLite transaction changed during inspection. Retry preflight.");
    using db = new Database(copy, { readwrite: true });

    return db.transaction(() => read(db)).deferred();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** On an idle WAL database even SQLite's read-only open creates empty -wal and -shm files.
 * Immutable mode can read the last checkpoint without them. Discard its result if any writer
 * changed the data file or opened a journal while reading. */
function checkpointSnapshot<A>(path: string, read: (db: Database) => A): { value: A } | undefined {
  const before = stamp(path);
  const hasJournal = () => regularFile(path + "-wal") || regularFile(path + "-journal");

  if (hasJournal()) return;
  const uri = pathToFileURL(path);
  uri.search = "immutable=1";
  const stable = () => before === stamp(path) && !hasJournal();

  try {
    using db = new Database(uri.href, sqlite.SQLITE_OPEN_READONLY | sqlite.SQLITE_OPEN_URI);
    const value = db.transaction(() => read(db)).deferred();

    if (stable()) return { value };
  } catch (error) {
    if (stable()) throw error;
  }

  return undefined;
}

/** Preflight can inspect a replacement before the host verifies its installation ID.
 * Keep committed WAL visible and run any required crash recovery only on a private copy. */
export function readSqliteSnapshot<A>(path: string, read: (db: Database) => A): A {
  for (let attempt = 0; attempt < 3; attempt++) {
    const clean = checkpointSnapshot(path, read);

    if (clean) return clean.value;

    if (regularFile(path + "-wal")) {
      if (!regularFile(path + "-shm")) return recoveryCopy(path, "-wal", read);
    } else if (!regularFile(path + "-journal")) continue;

    try {
      using db = new Database(path, { readonly: true });

      return db.transaction(() => read(db)).deferred();
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "SQLITE_READONLY_ROLLBACK")) throw error;

      return recoveryCopy(path, "-journal", read);
    }
  }

  throw new Error("The SQLite journal changed during inspection. Retry preflight.");
}
