import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bundledSqlite } from "./sqlite-native-asset.ts";

function configureGatewaySqlite() {
  if (!Bun.isMainThread || process.platform !== "darwin") return;

  if (bundledSqlite?.kind === "embedded") {
    const directory = mkdtempSync(join(tmpdir(), "canopy-sqlite-"));
    const library = join(directory, "libcanopy-sqlite.dylib");

    try {
      writeFileSync(library, readFileSync(bundledSqlite.path), { mode: 0o600 });
      // Bun opens the dylib synchronously. Its mapping remains valid after unlinking the private copy.
      Database.setCustomSQLite(library);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }

    return;
  }

  const library =
    bundledSqlite?.kind === "desktop"
      ? join(dirname(process.execPath), bundledSqlite.path)
      : process.env["CANOPY_SQLITE_LIBRARY"];

  if (library) Database.setCustomSQLite(library);
}

configureGatewaySqlite();
