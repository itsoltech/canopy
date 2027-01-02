import type { Database } from "bun:sqlite";
import {
  assertSqliteSchema,
  sqliteArchiveVersion,
  sqliteV4,
  sqliteV5,
  sqliteV6,
  sqliteV7,
  sqliteV8,
  sqliteV9,
  sqliteV10,
  sqliteV11,
  sqliteV12,
  sqliteV13,
  sqliteV14,
  sqliteV15,
  sqliteV16,
  sqliteV17,
  sqliteV18,
  sqliteV19,
  sqliteV20,
  sqliteV21,
  sqliteV22,
  sqliteV23,
  sqliteV24,
  sqliteV25,
  sqliteV26,
  sqliteV27,
  sqliteV28,
  sqliteV29,
  sqliteV30,
  sqliteV31,
  sqliteV32,
  sqliteV33,
  sqliteV34,
  sqliteV35,
  sqliteV36,
  sqliteV37,
  sqliteV38,
  sqliteV39,
  sqliteV40,
  sqliteV41,
  sqliteV42,
  sqliteV43,
  sqliteV44,
  sqliteV45,
  sqliteV46,
  sqliteV47,
  type StorageVersion,
  storageTableDefinitions,
  SQLITE_SCHEMA_VERSION,
  sqliteV2Base,
  sqliteV2Derived,
  sqliteV3Base,
  sqliteV3Derived,
} from "./index.ts";
import backfillV2 from "./v2-backfill.sql" with { type: "text" };
import backfillV7 from "./v7-activity-backfill.sql" with { type: "text" };
import backfillV9 from "./v9-advisor-usage-backfill.sql" with { type: "text" };
import storageObjectsV22 from "./v22-storage.sql" with { type: "text" };
import storageObjectsV46 from "./v46-storage.sql" with { type: "text" };
import { prepareReadExtension } from "../sqlite-client/worker/resources.ts";

export { sqliteArchiveVersion };

export async function upgradeSqliteFile(db: Database) {
  const storage = db.query("SELECT 1 FROM pragma_user_version WHERE user_version < 46").get();
  const library = storage ? await prepareReadExtension(AbortSignal.timeout(60_000)) : undefined;

  migrateSchema(db, library);
}

// ALTER ADD runs quick_check for each STRICT column, including every historical JSON payload.
// The trailing fields are nullable with no default. SQLite reads them as NULL in old records.
// Use the exact ALTER result, then reparse and validate the full schema before committing.
function addStorageColumns(db: Database, library: string, version: StorageVersion) {
  const table = `temp.canopy_v${version}`;
  db.exec(`CREATE TABLE ${table}(name TEXT PRIMARY KEY, source TEXT NOT NULL, target TEXT NOT NULL) STRICT`);
  const insert = db.query(`INSERT INTO ${table} VALUES(?,?,?)`);

  for (const { name, source, target } of storageTableDefinitions(version)) insert.run(name, source, target);

  const cookie = () =>
    db.query<{ schema_version: number }, []>("PRAGMA main.schema_version").safeIntegers(false).get()!.schema_version;

  const previous = cookie();
  db.loadExtension(library, `sqlite3_canopy_v${version}_init`);
  db.exec(`DROP TABLE ${table}`);
  db.exec(version === 22 ? storageObjectsV22 : storageObjectsV46);

  if (cookie() === previous) throw new Error("SQLite storage migration did not invalidate the schema cache");
}

/** Upgrade an offline authoritative database or a private restore image. SQLite rolls DDL, data,
 * journal changes, and the final version header back together after failure or process death. */
export function upgradeSqliteSchema(db: Database) {
  migrateSchema(db);
}

function migrateSchema(db: Database, library?: string) {
  db.exec("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
  db.transaction(() => {
    const version = sqliteArchiveVersion(db);

    if (version === SQLITE_SCHEMA_VERSION) return;

    if (version === 1) {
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
    }

    if (version < 3) {
      db.exec(sqliteV3Base);
      db.exec(sqliteV3Derived);
    }

    if (version < 4) db.exec(sqliteV4);

    if (version < 5) db.exec(sqliteV5);

    if (version < 6) db.exec(sqliteV6);

    if (version < 7) {
      db.exec(sqliteV7);
      db.exec(backfillV7);
    }

    if (version < 8) db.exec(sqliteV8);

    if (version < 9) {
      db.exec(sqliteV9);
      db.exec(backfillV9);
    }

    if (version < 10) db.exec(sqliteV10);

    if (version < 11) db.exec(sqliteV11);

    if (version < 12) db.exec(sqliteV12);

    if (version < 13) db.exec(sqliteV13);

    if (version < 14) db.exec(sqliteV14);

    if (version < 15) db.exec(sqliteV15);

    if (version < 16) db.exec(sqliteV16);

    if (version < 17) db.exec(sqliteV17);

    if (version < 18) db.exec(sqliteV18);

    if (version < 19) db.exec(sqliteV19);

    if (version < 20) db.exec(sqliteV20);

    if (version < 21) db.exec(sqliteV21);

    if (version < 22) {
      if (library) addStorageColumns(db, library, 22);
      else db.exec(sqliteV22);
    }

    if (version < 23) db.exec(sqliteV23);

    if (version < 24) db.exec(sqliteV24);

    if (version < 25) db.exec(sqliteV25);

    if (version < 26) db.exec(sqliteV26);

    if (version < 27) db.exec(sqliteV27);

    if (version < 28) db.exec(sqliteV28);

    if (version < 29) db.exec(sqliteV29);

    if (version < 30) db.exec(sqliteV30);

    if (version < 31) db.exec(sqliteV31);

    if (version < 32) db.exec(sqliteV32);

    if (version < 33) db.exec(sqliteV33);

    if (version < 34) db.exec(sqliteV34);

    if (version < 35) db.exec(sqliteV35);

    if (version < 36) db.exec(sqliteV36);

    if (version < 37) db.exec(sqliteV37);

    if (version < 38) db.exec(sqliteV38);

    if (version < 39) db.exec(sqliteV39);

    if (version < 40) db.exec(sqliteV40);

    if (version < 41) db.exec(sqliteV41);

    if (version < 42) db.exec(sqliteV42);

    if (version < 43) db.exec(sqliteV43);

    if (version < 44) db.exec(sqliteV44);

    if (version < 45) db.exec(sqliteV45);

    if (version < 46) {
      if (library) addStorageColumns(db, library, 46);
      else db.exec(sqliteV46);
    }

    db.exec(sqliteV47);
    db.exec(`PRAGMA user_version=${SQLITE_SCHEMA_VERSION}`);
    assertSqliteSchema(db);

    if (version === 1 && db.query("PRAGMA foreign_key_check").get())
      throw new Error("SQLite upgrade failed foreign key validation.");
  }).immediate();
}
