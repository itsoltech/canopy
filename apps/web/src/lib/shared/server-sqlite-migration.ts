import type { ui } from "@canopy/contracts";
import { isJsonObject, isString, type JsonValue } from "./json.ts";

export type ServerSqliteMigration = Pick<ui.ServerSqliteMigration, "installationId" | "docker" | "databaseDirectory">;

export { SERVER_SQLITE_MIGRATION_REQUIRED as migrationRequired } from "@canopy/contracts";

export const migrationEvent = "canopy:server-sqlite-migration";

export function readServerMigration(value: JsonValue | undefined): ServerSqliteMigration | undefined {
  if (value === undefined) return;

  if (isJsonObject(value)) {
    const { installationId, docker, databaseDirectory } = value;

    if (
      isString(installationId) &&
      installationId &&
      (docker === true || docker === false) &&
      isString(databaseDirectory) &&
      databaseDirectory
    )
      return { installationId, docker, databaseDirectory };
  }

  throw new Error("Could not read the server migration notice");
}

export function requireMigrationReview() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(migrationEvent));
}
