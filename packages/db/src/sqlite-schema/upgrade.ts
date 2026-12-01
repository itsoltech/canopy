import type { Database } from "bun:sqlite";
import {
  assertSqliteSchema,
  assertSqliteSchemaV1,
  SQLITE_SCHEMA_VERSION,
  sqliteV2Base,
  sqliteV2Derived,
} from "./index.ts";
import backfillV2 from "./v2-backfill.sql" with { type: "text" };

/** Older archives must be compared to their signed source manifest before upgrading the private copy. */
export function sqliteArchiveVersion(db: Database) {
  const version = db.query<{ user_version: number }, []>("PRAGMA user_version").safeIntegers(false).get()?.user_version;

  if (version === 1) {
    assertSqliteSchemaV1(db);

    return 1;
  }

  assertSqliteSchema(db);

  return SQLITE_SCHEMA_VERSION;
}

/** Upgrade an offline authoritative database or a private restore image. SQLite rolls DDL, data,
 * journal changes, and the final version header back together after failure or process death. */
export function upgradeSqliteSchema(db: Database) {
  db.exec("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
  db.transaction(() => {
    if (sqliteArchiveVersion(db) === SQLITE_SCHEMA_VERSION) return;
    db.function("canopy_v2_unwrap_part", { deterministic: true }, (text: string) =>
      text.replace(/^\[Message part [0-9]+\/[0-9]+\]\n/, ""),
    );
    db.function(
      "canopy_v2_receipt_label",
      { deterministic: true },
      (text: string | null) => text?.replace(/^Received (?:a|[0-9]+) ([^ ]+) messages?/, "$1") ?? null,
    );
    db.exec(sqliteV2Base);
    db.exec(backfillV2);
    db.exec(sqliteV2Derived);
    db.exec(`PRAGMA user_version=${SQLITE_SCHEMA_VERSION}`);
    assertSqliteSchema(db);

    if (db.query("PRAGMA foreign_key_check").get()) throw new Error("SQLite upgrade failed foreign key validation.");
  }).immediate();
}
