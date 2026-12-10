import { Database } from "bun:sqlite";
import { closeSync, openSync } from "node:fs";
import { desktopImportLockPath } from "./database-profile.ts";
import { setTimeout as delay } from "node:timers/promises";

/** Electron's instance lock belongs to main. An old controller may still be copying or stopping its
 * source after main exits. Hold an OS-backed lock across the status check, postgres startup and stop. */
export async function serializePostgresImport<T>(directory: string, signal: AbortSignal, work: () => Promise<T>) {
  const path = desktopImportLockPath(directory);
  closeSync(openSync(path, "a", 0o600));
  using lock = new Database(path, { readwrite: true });
  lock.exec("PRAGMA busy_timeout=0");

  for (;;) {
    signal.throwIfAborted();

    try {
      lock.exec("BEGIN IMMEDIATE");
      break;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "SQLITE_BUSY")) throw error;
      await delay(250, undefined, { signal });
    }
  }

  // Closing this connection releases its transaction even if the controller dies.
  return await work();
}
