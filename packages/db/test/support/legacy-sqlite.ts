import type { Database } from "bun:sqlite";
import { registerSqliteSchemaFunctions } from "../../src/sqlite-schema/functions.ts";
import {
  SQLITE_APPLICATION_ID,
  sqliteV2Base,
  sqliteV2Derived,
  sqliteV3Base,
  sqliteV3Derived,
} from "../../src/sqlite-schema/index.ts";
import { sqliteV1Base, sqliteV1Derived } from "../../src/sqlite-schema/v1.ts";

/** Reconstruct a v3 snapshot whose historical rows predate write triggers and local seeds. */
export function legacyV3Snapshot(db: Database) {
  registerSqliteSchemaFunctions(db);
  db.exec("PRAGMA foreign_keys=ON");
  db.transaction(() => db.exec([sqliteV1Base, sqliteV2Base, sqliteV3Base].join("\n"))).immediate();

  return db.transaction(() => {
    db.exec([sqliteV1Derived, sqliteV2Derived, sqliteV3Derived].join("\n"));
    db.exec(`PRAGMA application_id=${SQLITE_APPLICATION_ID}; PRAGMA user_version=3`);
  }).immediate;
}

export function legacyReceipt(db: Database, operation: string) {
  db.exec("CREATE TABLE canopy_postgres_import(operation TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID");
  db.query("INSERT INTO canopy_postgres_import VALUES (?)").run(operation);
}
