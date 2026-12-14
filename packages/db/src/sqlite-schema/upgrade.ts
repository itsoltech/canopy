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
  SQLITE_SCHEMA_VERSION,
  sqliteV2Base,
  sqliteV2Derived,
  sqliteV3Base,
  sqliteV3Derived,
} from "./index.ts";
import backfillV2 from "./v2-backfill.sql" with { type: "text" };
import backfillV7 from "./v7-activity-backfill.sql" with { type: "text" };
import backfillV9 from "./v9-advisor-usage-backfill.sql" with { type: "text" };

export { sqliteArchiveVersion };

/** Upgrade an offline authoritative database or a private restore image. SQLite rolls DDL, data,
 * journal changes, and the final version header back together after failure or process death. */
export function upgradeSqliteSchema(db: Database) {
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

    if (version < 22) db.exec(sqliteV22);

    if (version < 23) db.exec(sqliteV23);

    if (version < 24) db.exec(sqliteV24);

    if (version < 25) db.exec(sqliteV25);

    if (version < 26) db.exec(sqliteV26);

    db.exec(sqliteV27);
    db.exec(`PRAGMA user_version=${SQLITE_SCHEMA_VERSION}`);
    assertSqliteSchema(db);

    if (version === 1 && db.query("PRAGMA foreign_key_check").get())
      throw new Error("SQLite upgrade failed foreign key validation.");
  }).immediate();
}
