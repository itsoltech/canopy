// oxlint-disable-next-line typescript/triple-slash-reference -- consumers compile this module under their own tsconfig and need the SQL module declaration.
/// <reference path="../sql-modules.d.ts" />
import { Database } from "bun:sqlite";
import { sqliteV1Base, sqliteV1Derived, sqliteV1Seeds } from "./v1.ts";
import sqliteV2Base from "./v2-base.sql" with { type: "text" };
import sqliteV2Derived from "./v2-derived.sql" with { type: "text" };
import sqliteV3Base from "./v3-base.sql" with { type: "text" };
import sqliteV3Derived from "./v3-derived.sql" with { type: "text" };
import { registerSqliteSchemaFunctions } from "./functions.ts";

export { sqliteV2Base, sqliteV2Derived, sqliteV3Base, sqliteV3Derived };

export { restoreSqliteSequence } from "./sequences.ts";

export const POSTGRES_BASELINE_MIGRATION = 246;
export const SQLITE_APPLICATION_ID = 0x434e5059;
export const SQLITE_SCHEMA_VERSION = 3;

const v1 = { version: 1, base: sqliteV1Base, derived: sqliteV1Derived };
const v2 = { version: 2, base: v1.base + "\n" + sqliteV2Base, derived: v1.derived + "\n" + sqliteV2Derived };

const current = {
  version: SQLITE_SCHEMA_VERSION,
  base: v2.base + "\n" + sqliteV3Base,
  derived: v2.derived + "\n" + sqliteV3Derived,
};

type Schema = typeof current;

const internal = new Set([
  "canopy_sqlite_counters",
  "canopy_replication_pending",
  "canopy_replication_adjustments",
  "canopy_slack_topic_keys",
  "slack_context_reply_sources",
  "slack_topics_dependencies",
  "thread_transfers_committed_family",
  "slack_topics_search",
]);

export function isSqliteSchemaInternalTable(name: string) {
  return (
    internal.has(name) ||
    name.startsWith("sqlite_") ||
    /^slack_topics_search_(config|content|data|docsize|idx)$/.test(name)
  );
}

function header(db: Database) {
  return db
    .query<{ application_id: number; user_version: number }, []>(
      "SELECT application_id,user_version FROM pragma_application_id,pragma_user_version",
    )
    .safeIntegers(false)
    .get()!;
}

interface SchemaObject {
  readonly name: string;
  readonly type: string;
  readonly tbl_name: string;
  readonly sql: string | null;
}

function objects(db: Database) {
  return db
    .query<SchemaObject, []>(`SELECT name,type,tbl_name,sql FROM sqlite_schema
    WHERE tbl_name NOT IN ('sqlite_stat1','sqlite_stat4') ORDER BY name,type`)
    .all();
}

const manifests = new Map<string, Map<string, SchemaObject>>();

function expectedSchema(schema: Schema, complete: boolean) {
  const key = schema.version + (complete ? "/complete" : "/tables");
  const cached = manifests.get(key);

  if (cached) return cached;
  using db = new Database(":memory:");
  registerSqliteSchemaFunctions(db);
  db.exec(schema.base);

  if (complete) db.exec(schema.derived);
  const manifest = new Map(objects(db).map((o) => [o.name, o]));
  manifests.set(key, manifest);

  return manifest;
}

function assertObjects(db: Database, schema: Schema, complete: boolean) {
  const expected = new Map(expectedSchema(schema, complete));

  for (const object of objects(db)) {
    const known = expected.get(object.name);

    if (!known) {
      // The bootstrap and importer each install a receipt after validating the data schema.
      if (
        (object.type === "table" || (object.type === "index" && object.sql === null)) &&
        ["canopy_database_identity", "canopy_postgres_import"].includes(object.tbl_name)
      )
        continue;
      throw new Error(`Unexpected SQLite schema object ${object.name}`);
    }

    if (known.type !== object.type || known.sql !== object.sql || known.tbl_name !== object.tbl_name)
      throw new Error(`SQLite schema definition mismatch for ${object.name}`);
    expected.delete(object.name);
  }

  if (expected.size) throw new Error(`Missing SQLite schema object ${expected.keys().next().value}`);
}

/** Validate the installed DDL without scanning user data. The importer independently verifies every copied row. */
function assertVersion(db: Database, schema: Schema) {
  registerSqliteSchemaFunctions(db);
  const version = header(db);

  if (version.application_id !== SQLITE_APPLICATION_ID || version.user_version !== schema.version)
    throw new Error("Unrecognized or incomplete Canopy SQLite schema");
  assertObjects(db, schema, true);
}

export function assertSqliteSchema(db: Database) {
  assertVersion(db, current);
}

export function assertSqliteSchemaV1(db: Database) {
  assertVersion(db, v1);
}

export function assertSqliteSchemaV2(db: Database) {
  assertVersion(db, v2);
}

function configure(db: Database) {
  registerSqliteSchemaFunctions(db);
  db.exec("PRAGMA foreign_keys=ON");

  if (!db.query("SELECT 1 FROM pragma_foreign_keys WHERE foreign_keys=1").get())
    throw new Error("SQLite schema creation requires foreign key enforcement");
}

/** Create fresh native tables, or an import target without seeds or behavior triggers. */
function createSchema(db: Database, schema: Schema, forImport = false) {
  configure(db);
  db.transaction(() => {
    const version = header(db);

    if (version.application_id === SQLITE_APPLICATION_ID) {
      if (!forImport) return assertVersion(db, schema);

      if (version.user_version !== 0) throw new Error("Cannot import into an initialized SQLite database");

      return assertObjects(db, schema, false);
    }

    if (version.application_id || version.user_version || objects(db).length)
      throw new Error("Refusing to initialize a nonempty or unrecognized SQLite database");
    db.exec(schema.base);
    db.exec(`PRAGMA application_id=${SQLITE_APPLICATION_ID}`);

    if (forImport) return;
    db.exec(sqliteV1Seeds);
    db.exec(schema.derived);
    db.exec(`PRAGMA user_version=${schema.version}`);
  }).immediate();
}

export function createSqliteSchema(db: Database, options: { forImport?: boolean } = {}) {
  createSchema(db, current, options.forImport);
}

export function createSqliteSchemaV1(db: Database) {
  createSchema(db, v1);
}

export function createSqliteSchemaV2(db: Database) {
  createSchema(db, v2);
}

export function finishSqliteImportSchema(db: Database) {
  const schema = current;
  configure(db);
  db.transaction(() => {
    const version = header(db);

    if (version.application_id !== SQLITE_APPLICATION_ID || version.user_version !== 0)
      throw new Error("Expected an incomplete Canopy SQLite import");
    assertObjects(db, schema, false);

    // The epoch-change trigger resets this bound on future writes. Validate it on the imported snapshot.
    if (db.query("SELECT 1 FROM thread_replication_clock WHERE replay_floor_seq > head_seq LIMIT 1").get())
      throw new Error("Imported replication replay floor exceeds head sequence");
    db.exec(schema.derived);
    db.exec(`PRAGMA user_version=${schema.version}`);
    assertSqliteSchema(db);
  }).immediate();
}
