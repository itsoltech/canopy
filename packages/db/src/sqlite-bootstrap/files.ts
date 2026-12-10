import { Database } from "bun:sqlite";
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";

export function regularFile(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });

  if (stat && !stat.isFile()) throw new Error("The gateway database path must be a regular file.");

  return stat !== undefined;
}

export function syncDirectory(path: string) {
  if (process.platform === "win32") return;
  const fd = openSync(dirname(path), "r");

  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function prepareDirectory(path: string) {
  const missing: string[] = [];

  for (let entry = dirname(path); !lstatSync(entry, { throwIfNoEntry: false }); entry = dirname(entry)) {
    missing.push(entry);

    if (dirname(entry) === entry) break;
  }

  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

  // Persist the directory entries leading to a newly provisioned installation before fencing PG.
  for (const entry of missing) syncDirectory(entry);
}

export function initializePrivateFile(path: string) {
  assertNoOrphanSidecars(path);
  closeSync(openSync(path, "wx", 0o600));
  syncDirectory(path);
}

export function prepareMarkerFile(path: string) {
  if (regularFile(path)) return;

  try {
    initializePrivateFile(path);
  } catch (error) {
    // Another initializer can publish the inode before either obtains the SQLite transaction lock.
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST" && regularFile(path))) throw error;
  }
}

export function assertNoOrphanSidecars(path: string) {
  if (["-wal", "-shm", "-journal"].some((suffix) => regularFile(path + suffix)) && !regularFile(path))
    throw new Error("The SQLite database is missing but its recovery files remain.");
}

/** Read-only open normally suffices. After an interrupted page spill SQLite must first undo the hot journal. */
export function inspectDatabase(path: string) {
  const db = new Database(path, { readonly: true });

  try {
    db.query("PRAGMA schema_version").get();

    return db;
  } catch (error) {
    db.close();

    if (!(error instanceof Error && "code" in error && String(error.code).startsWith("SQLITE_READONLY"))) throw error;

    return new Database(path, { readwrite: true });
  }
}

/** The serving gateway and offline schema upgrades take the same exclusive sidecar lock. */
export function trySqliteFileLease(path: string) {
  prepareMarkerFile(path);
  const db = new Database(path, { readwrite: true });

  try {
    db.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE");

    return db;
  } catch (error) {
    db.close();

    if (error instanceof Error && "code" in error && error.code === "SQLITE_BUSY") return undefined;
    throw error;
  }
}
