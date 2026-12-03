import { isAbsolute } from "node:path";

export class DatabaseMigrationError extends Error {}

export function sqlitePath(env: NodeJS.ProcessEnv) {
  const path = env["CANOPY_SQLITE_PATH"];

  if (path !== undefined && !isAbsolute(path))
    throw new DatabaseMigrationError("Use an absolute SQLite database path.");

  return path;
}
