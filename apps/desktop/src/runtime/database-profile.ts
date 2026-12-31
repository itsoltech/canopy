import { lstatSync } from "node:fs";
import { join } from "node:path";

export const sqliteDatabasePath = (directory: string) => join(directory, "gateway.sqlite");

export function hasSqliteState(directory: string) {
  const path = sqliteDatabasePath(directory);

  return ["", ".authority", ".postgres-import", ".desktop-import-lock", "-wal", "-shm", "-journal"].some((suffix) =>
    lstatSync(path + suffix, { throwIfNoEntry: false }),
  );
}

export function hasPostgresData(directory: string) {
  return !!lstatSync(join(directory, "postgres", "data"), { throwIfNoEntry: false });
}

export function hasLocalGatewayIdentity(directory: string) {
  return ["local-worker/worker.json", "local-gateway-tls/certificate.pem"].some((relative) =>
    lstatSync(join(directory, relative), { throwIfNoEntry: false }),
  );
}
