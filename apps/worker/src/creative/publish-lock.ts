import { Database } from "bun:sqlite";
import { closeSync, fstatSync, openSync, rmSync, lstatSync } from "node:fs";
import { join } from "node:path";

const WAIT_MS = 30_000;

/**
 * Lets one process at a time publish to a folder. The operating system releases SQLite's lock when a process
 * dies, so an interrupted publish never blocks the next one. The action takes milliseconds and must be synchronous.
 */
export function publishExclusively<Result>(folder: string, action: () => Result): Result {
  const path = join(folder, ".creative-preview.lock");

  for (;;) {
    const existing = lstatSync(path, { throwIfNoEntry: false });

    if (existing && (!existing.isFile() || existing.nlink !== 1 || existing.size !== 0))
      throw new Error("The preview lock path is already in use. Choose a different output folder.");

    const file = openSync(path, "a");
    // The previous holder removes the file. Those who waited for it then lock the new one.
    const replaced = () => lstatSync(path, { throwIfNoEntry: false })?.ino !== fstatSync(file).ino;

    try {
      using lock = new Database(path);
      lock.run(`PRAGMA busy_timeout = ${WAIT_MS}`);

      try {
        lock.run("BEGIN EXCLUSIVE");
      } catch (cause) {
        // SQLite refuses a file that was removed.
        if (replaced()) continue;
        throw cause;
      }

      if (replaced()) continue;

      try {
        return action();
      } finally {
        try {
          rmSync(path, { force: true });
        } catch {
          // Windows keeps a file that others have open. It is empty and serves the next publish.
        }
      }
    } finally {
      closeSync(file);
    }
  }
}
