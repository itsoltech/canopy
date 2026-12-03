import { trySqliteFileLease } from "./sqlite-bootstrap/index.ts";
import { isAbsolute } from "node:path";
import { DatabaseMigrationError } from "./migration-source.ts";

function tryAcquire(path: string): Disposable | undefined {
  if (!isAbsolute(path)) throw new DatabaseMigrationError("Use an absolute SQLite database path.");

  return trySqliteFileLease(path);
}

/** Shared by a serving gateway and every operation which requires it to remain offline. The lock
 * lives outside the application database, so ordinary writes and online exports remain available. */
export const trySqliteLifecycle = (path: string) => tryAcquire(path + ".lifecycle");

export function acquireSqliteLifecycle(path: string) {
  const lock = trySqliteLifecycle(path);

  if (!lock) throw new DatabaseMigrationError("The gateway database is in use. Stop the gateway and retry.");

  return lock;
}

export const trySqliteShutdownClaim = (path: string) => tryAcquire(path + ".shutdown-claim");
