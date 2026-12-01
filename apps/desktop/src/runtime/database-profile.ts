import { lstatSync } from "node:fs";
import { join } from "node:path";

export const sqliteDatabasePath = (directory: string) => join(directory, "gateway.sqlite");

export const desktopImportLockPath = (directory: string) => sqliteDatabasePath(directory) + ".desktop-import-lock";

export function hasSqliteState(directory: string) {
  const path = sqliteDatabasePath(directory);

  return ["", ".authority", ".postgres-import", ".desktop-import-lock", "-wal", "-shm", "-journal"].some((suffix) =>
    lstatSync(path + suffix, { throwIfNoEntry: false }),
  );
}

export const postgresDataPath = (directory: string) => join(directory, "postgres", "data");

export function hasPostgresData(directory: string) {
  return !!lstatSync(postgresDataPath(directory), { throwIfNoEntry: false });
}

export function hasLocalGatewayIdentity(directory: string) {
  return ["local-worker/worker.json", "local-gateway-tls/certificate.pem"].some((relative) =>
    lstatSync(join(directory, relative), { throwIfNoEntry: false }),
  );
}
