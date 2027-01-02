// oxlint-disable-next-line typescript/triple-slash-reference -- consumers compile this module under their own tsconfig and need the SQL module declaration.
/// <reference path="../sql-modules.d.ts" />
import { Database } from "bun:sqlite";
import { sqliteV1Base, sqliteV1Derived, sqliteV1Seeds } from "./v1.ts";
import providerLimit from "./behavior/provider-limit.sql" with { type: "text" };
import sqliteV2Base from "./v2-base.sql" with { type: "text" };
import sqliteV2Derived from "./v2-derived.sql" with { type: "text" };
import sqliteV3Base from "./v3-base.sql" with { type: "text" };
import sqliteV3Derived from "./v3-derived.sql" with { type: "text" };
import sqliteV4Tools from "./v4-tools.sql" with { type: "text" };
import sqliteV4Chat from "./v4-chat.sql" with { type: "text" };
import sqliteV5WorkerReports from "./v5-worker-reports.sql" with { type: "text" };
import sqliteV5MessengerDispatch from "./v5-messenger-dispatch.sql" with { type: "text" };
import sqliteV6 from "./v6-plugin-proposals.sql" with { type: "text" };
import sqliteV7 from "./v7-activity.sql" with { type: "text" };
import providerUsageV8 from "./v8-provider-usage.sql" with { type: "text" };
import advisorUsageV9 from "./v9-advisor-usage.sql" with { type: "text" };
import usageActivityView from "./usage-activity-view.sql" with { type: "text" };
import sqliteV10 from "./v10-quota-recovery.sql" with { type: "text" };
import sqliteV11 from "./v11-external-mcp.sql" with { type: "text" };
import sqliteV12 from "./v12-external-mcp-exposure.sql" with { type: "text" };
import roomsV13 from "./v13-bot-rooms.sql" with { type: "text" };
import roomMaterialsV13 from "./v13-room-materials.sql" with { type: "text" };
import roomThreadsV13 from "./v13-room-threads.sql" with { type: "text" };
import sqliteV14 from "./v14-finish.sql" with { type: "text" };
import sqliteV15 from "./v15-owner-rooms.sql" with { type: "text" };
import sqliteV16 from "./v16-mobile-push.sql" with { type: "text" };
import sqliteV17 from "./v17-room-replies.sql" with { type: "text" };
import sqliteV18 from "./v18-show-model.sql" with { type: "text" };
import sqliteV19 from "./v19-worker-update.sql" with { type: "text" };
import sqliteV20 from "./v20-issue-thread-mentions.sql" with { type: "text" };
import sqliteV21 from "./v21-policy-pause.sql" with { type: "text" };
import storageColumnsV22 from "./v22-columns.sql" with { type: "text" };
import storageObjectsV22 from "./v22-storage.sql" with { type: "text" };
import poolV23 from "./v23-worker-pools.sql" with { type: "text" };
import guardsV23 from "./v23-pool-guards.sql" with { type: "text" };
import sqliteV24 from "./v24-managed-pools.sql" with { type: "text" };
import sqliteV25 from "./v25-pool-git.sql" with { type: "text" };
import sqliteV26 from "./v26-pool-automation.sql" with { type: "text" };
import sqliteV27 from "./v27-pool-boat-bases.sql" with { type: "text" };
import sqliteV28 from "./v28-automations.sql" with { type: "text" };
import sqliteV29 from "./v29-automation-threads.sql" with { type: "text" };
import sqliteV30 from "./v30-automation-scenarios.sql" with { type: "text" };
import sqliteV31 from "./v31-discord-owners.sql" with { type: "text" };
import sqliteV32 from "./v32-pool-network.sql" with { type: "text" };
import sqliteV33 from "./v33-personal-vault.sql" with { type: "text" };
import sqliteV34 from "./v34-connector-batches.sql" with { type: "text" };
import sqliteV35 from "./v35-messenger-names.sql" with { type: "text" };
import sqliteV36 from "./v36-project-switch.sql" with { type: "text" };
import sqliteV37 from "./v37-memory-note-review.sql" with { type: "text" };
import sqliteV38 from "./v38-owner-push.sql" with { type: "text" };
import sqliteV39 from "./v39-autoresearch.sql" with { type: "text" };
import sqliteV40 from "./v40-autoresearch-trials.sql" with { type: "text" };
import sqliteV41 from "./v41-autoresearch-plans.sql" with { type: "text" };
import lifecycleV42 from "./v42-autoresearch-lifecycle.sql" with { type: "text" };
import pushV42 from "./v42-research-push.sql" with { type: "text" };
import sqliteV43 from "./v43-show-timeline.sql" with { type: "text" };
import sqliteV44 from "./v44-process-watchdogs.sql" with { type: "text" };
import sqliteV45 from "./v45-messenger-posts.sql" with { type: "text" };
import storageColumnsV46 from "./v46-columns.sql" with { type: "text" };
import storageObjectsV46 from "./v46-storage.sql" with { type: "text" };
import sqliteV47 from "./v47-webhooks.sql" with { type: "text" };
import { registerSqliteSchemaFunctions } from "./functions.ts";

export const sqliteV22 = [storageColumnsV22, storageObjectsV22].join("\n");

export const sqliteV46 = [storageColumnsV46, storageObjectsV46].join("\n");

export const sqliteV23 = [poolV23, guardsV23].join("\n");

export const sqliteV42 = [lifecycleV42, pushV42].join("\n");

export const sqliteV13 = [roomsV13, roomMaterialsV13, roomThreadsV13].join("\n");

export const sqliteV4 = [sqliteV4Tools, sqliteV4Chat].join("\n");

export const sqliteV5 = [sqliteV5WorkerReports, sqliteV5MessengerDispatch].join("\n");

export const sqliteV8 = [providerUsageV8, providerLimit].join("\n");

export const sqliteV9 = [advisorUsageV9, usageActivityView].join("\n");

export {
  sqliteV2Base,
  sqliteV2Derived,
  sqliteV3Base,
  sqliteV3Derived,
  sqliteV6,
  sqliteV7,
  sqliteV10,
  sqliteV11,
  sqliteV12,
  sqliteV14,
  sqliteV15,
  sqliteV16,
  sqliteV17,
  sqliteV18,
  sqliteV19,
  sqliteV20,
  sqliteV21,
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
  sqliteV43,
  sqliteV44,
  sqliteV45,
  sqliteV47,
};

export const SQLITE_APPLICATION_ID = 0x434e5059;
export const SQLITE_SCHEMA_VERSION = 47;

const v1 = { version: 1, base: sqliteV1Base, derived: sqliteV1Derived };

const v2 = {
  version: 2,
  base: v1.base + "\n" + sqliteV2Base,
  derived: v1.derived + "\n" + sqliteV2Derived,
};

const v3 = {
  version: 3,
  base: v2.base + "\n" + sqliteV3Base,
  derived: v2.derived + "\n" + sqliteV3Derived,
};

const v4 = { ...v3, version: 4, derived: v3.derived + "\n" + sqliteV4 };
const v5 = { ...v4, version: 5, derived: v4.derived + "\n" + sqliteV5 };
const v6 = { ...v5, version: 6, derived: v5.derived + "\n" + sqliteV6 };
const v7 = { ...v6, version: 7, derived: v6.derived + "\n" + sqliteV7 };
const v8 = { ...v7, version: 8, derived: v7.derived + "\n" + sqliteV8 };
const v9 = { ...v8, version: 9, derived: v8.derived + "\n" + sqliteV9 };
const v10 = { ...v9, version: 10, derived: v9.derived + "\n" + sqliteV10 };
const v11 = { ...v10, version: 11, derived: v10.derived + "\n" + sqliteV11 };
const v12 = { ...v11, version: 12, derived: v11.derived + "\n" + sqliteV12 };
const v13 = { ...v12, version: 13, derived: v12.derived + "\n" + sqliteV13 };
const v14 = { ...v13, version: 14, derived: v13.derived + "\n" + sqliteV14 };
const v15 = { ...v14, version: 15, derived: v14.derived + "\n" + sqliteV15 };
const v16 = { ...v15, version: 16, derived: v15.derived + "\n" + sqliteV16 };
const v17 = { ...v16, version: 17, derived: v16.derived + "\n" + sqliteV17 };
const v18 = { ...v17, version: 18, derived: v17.derived + "\n" + sqliteV18 };
const v19 = { ...v18, version: 19, derived: v18.derived + "\n" + sqliteV19 };
const v20 = { ...v19, version: 20, derived: v19.derived + "\n" + sqliteV20 };
const v21 = { ...v20, version: 21, derived: v20.derived + "\n" + sqliteV21 };
const v22 = { ...v21, version: 22, derived: v21.derived + "\n" + sqliteV22 };
const v23 = { ...v22, version: 23, derived: v22.derived + "\n" + sqliteV23 };
const v24 = { ...v23, version: 24, derived: v23.derived + "\n" + sqliteV24 };
const v25 = { ...v24, version: 25, derived: v24.derived + "\n" + sqliteV25 };
const v26 = { ...v25, version: 26, derived: v25.derived + "\n" + sqliteV26 };
const v27 = { ...v26, version: 27, derived: v26.derived + "\n" + sqliteV27 };
const v28 = { ...v27, version: 28, derived: v27.derived + "\n" + sqliteV28 };
const v29 = { ...v28, version: 29, derived: v28.derived + "\n" + sqliteV29 };
const v30 = { ...v29, version: 30, derived: v29.derived + "\n" + sqliteV30 };
const v31 = { ...v30, version: 31, derived: v30.derived + "\n" + sqliteV31 };
const v32 = { ...v31, version: 32, derived: v31.derived + "\n" + sqliteV32 };

const v33 = { ...v32, version: 33, derived: v32.derived + "\n" + sqliteV33 };
const v34 = { ...v33, version: 34, derived: v33.derived + "\n" + sqliteV34 };
const v35 = { ...v34, version: 35, derived: v34.derived + "\n" + sqliteV35 };
const v36 = { ...v35, version: 36, derived: v35.derived + "\n" + sqliteV36 };

const v37 = { ...v36, version: 37, derived: v36.derived + "\n" + sqliteV37 };

const v38 = { ...v37, version: 38, derived: v37.derived + "\n" + sqliteV38 };

const v39 = { ...v38, version: 39, derived: v38.derived + "\n" + sqliteV39 };

const v40 = { ...v39, version: 40, derived: v39.derived + "\n" + sqliteV40 };

const v41 = { ...v40, version: 41, derived: v40.derived + "\n" + sqliteV41 };

const v42 = { ...v41, version: 42, derived: v41.derived + "\n" + sqliteV42 };

const v43 = { ...v42, version: 43, derived: v42.derived + "\n" + sqliteV43 };

const v44 = { ...v43, version: 44, derived: v43.derived + "\n" + sqliteV44 };

const v45 = { ...v44, version: 45, derived: v44.derived + "\n" + sqliteV45 };

const v46 = { ...v45, version: 46, derived: v45.derived + "\n" + sqliteV46 };

const current = { ...v46, version: SQLITE_SCHEMA_VERSION, derived: v46.derived + "\n" + sqliteV47 };

const schemas = [
  v1,
  v2,
  v3,
  v4,
  v5,
  v6,
  v7,
  v8,
  v9,
  v10,
  v11,
  v12,
  v13,
  v14,
  v15,
  v16,
  v17,
  v18,
  v19,
  v20,
  v21,
  v22,
  v23,
  v24,
  v25,
  v26,
  v27,
  v28,
  v29,
  v30,
  v31,
  v32,
  v33,
  v34,
  v35,
  v36,
  v37,
  v38,
  v39,
  v40,
  v41,
  v42,
  v43,
  v44,
  v45,
  v46,
  current,
];

type Schema = typeof current;

function schemaForVersion(version: number) {
  const schema = schemas.find((candidate) => candidate.version === version);

  if (!schema) throw new Error("Unrecognized or incomplete Canopy SQLite schema");

  return schema;
}

export { isSqliteSchemaInternalTable } from "./internal-tables.ts";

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

const manifests = new Map<number, Map<string, SchemaObject>>();

function expectedSchema(schema: Schema) {
  const cached = manifests.get(schema.version);

  if (cached) return cached;
  using db = new Database(":memory:");
  registerSqliteSchemaFunctions(db);
  db.exec(schema.base);
  db.exec(schema.derived);
  const manifest = new Map(objects(db).map((o) => [o.name, o]));
  manifests.set(schema.version, manifest);

  return manifest;
}

const storageAdditions = {
  22: new Map([
    ["thread_events", "raw_storage BLOB, raw_bytes INTEGER, raw_images TEXT"],
    ["thread_replication_content", "original_bytes INTEGER"],
    ["thread_replication_journal", "original_bytes INTEGER"],
  ]),
  46: new Map([["thread_events", "payload_storage BLOB, payload_bytes INTEGER"]]),
};

export type StorageVersion = keyof typeof storageAdditions;

export function assertStorageColumnLayout(version: StorageVersion, name: string, source: string, target: string) {
  const columns = storageAdditions[version].get(name);

  // SQLite preserves the bundled SQL's line endings. Keep the matched separator byte for byte.
  if (!columns || source === target || source.replace(/,\r?\n  CONSTRAINT/, ", " + columns + "$&") !== target)
    throw new Error("Unexpected SQLite storage column layout");
}

/** Both definitions come from executing the original migrations on empty SQLite databases. */
export function storageTableDefinitions(version: StorageVersion) {
  const before = expectedSchema(schemaForVersion(version - 1));
  const after = expectedSchema(schemaForVersion(version));

  return Array.from(storageAdditions[version].keys(), (name) => {
    const source = before.get(name)?.sql;
    const target = after.get(name)?.sql;

    if (!source || !target) throw new Error("Missing SQLite storage table definition");

    assertStorageColumnLayout(version, name, source, target);

    return { name, source, target };
  });
}

function assertObjects(db: Database, schema: Schema) {
  const expected = new Map(expectedSchema(schema));

  for (const object of objects(db)) {
    const known = expected.get(object.name);

    if (!known) {
      // Installation receipts may include a completed legacy import.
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

/** Validate the installed DDL without scanning user data. */
function assertVersion(db: Database, schema: Schema) {
  registerSqliteSchemaFunctions(db);
  const version = header(db);

  if (version.application_id !== SQLITE_APPLICATION_ID || version.user_version !== schema.version)
    throw new Error("Unrecognized or incomplete Canopy SQLite schema");
  assertObjects(db, schema);
}

export function assertSqliteSchema(db: Database) {
  assertVersion(db, current);
}

/** Validate the authenticated archive's original schema before upgrading its private copy. */
export function sqliteArchiveVersion(db: Database) {
  const schema = schemaForVersion(header(db).user_version);
  assertVersion(db, schema);

  return schema.version;
}

function configure(db: Database) {
  registerSqliteSchemaFunctions(db);
  db.exec("PRAGMA foreign_keys=ON");

  if (!db.query("SELECT 1 FROM pragma_foreign_keys WHERE foreign_keys=1").get())
    throw new Error("SQLite schema creation requires foreign key enforcement");
}

function createSchema(db: Database, schema: Schema) {
  configure(db);
  db.transaction(() => {
    const version = header(db);

    if (version.application_id === SQLITE_APPLICATION_ID) return assertVersion(db, schema);

    if (version.application_id || version.user_version || objects(db).length)
      throw new Error("Refusing to initialize a nonempty or unrecognized SQLite database");
    db.exec(schema.base);
    db.exec(`PRAGMA application_id=${SQLITE_APPLICATION_ID}`);
    db.exec(sqliteV1Seeds);
    db.exec(schema.derived);
    db.exec(`PRAGMA user_version=${schema.version}`);
  }).immediate();
}

export const createSqliteSchema = (db: Database) => createSchema(db, current);
export const createSqliteSchemaV1 = (db: Database) => createSchema(db, v1);
export const createSqliteSchemaV2 = (db: Database) => createSchema(db, v2);
export const createSqliteSchemaV3 = (db: Database) => createSchema(db, v3);
export const createSqliteSchemaV4 = (db: Database) => createSchema(db, v4);
export const createSqliteSchemaV5 = (db: Database) => createSchema(db, v5);
export const createSqliteSchemaV6 = (db: Database) => createSchema(db, v6);
export const createSqliteSchemaV7 = (db: Database) => createSchema(db, v7);
export const createSqliteSchemaV8 = (db: Database) => createSchema(db, v8);

export const createSqliteSchemaV10 = (db: Database) => createSchema(db, v10);

export const createSqliteSchemaV11 = (db: Database) => createSchema(db, v11);

export const createSqliteSchemaV12 = (db: Database) => createSchema(db, v12);

export const createSqliteSchemaV13 = (db: Database) => createSchema(db, v13);

export const createSqliteSchemaV14 = (db: Database) => createSchema(db, v14);

export const createSqliteSchemaV15 = (db: Database) => createSchema(db, v15);

export const createSqliteSchemaV16 = (db: Database) => createSchema(db, v16);

export const createSqliteSchemaV17 = (db: Database) => createSchema(db, v17);

export const createSqliteSchemaV18 = (db: Database) => createSchema(db, v18);

export const createSqliteSchemaV19 = (db: Database) => createSchema(db, v19);

export const createSqliteSchemaV20 = (db: Database) => createSchema(db, v20);

export const createSqliteSchemaV21 = (db: Database) => createSchema(db, v21);

export const createSqliteSchemaV22 = (db: Database) => createSchema(db, v22);

export const createSqliteSchemaV23 = (db: Database) => createSchema(db, v23);

export const createSqliteSchemaV24 = (db: Database) => createSchema(db, v24);

export const createSqliteSchemaV25 = (db: Database) => createSchema(db, v25);

export const createSqliteSchemaV26 = (db: Database) => createSchema(db, v26);

export const createSqliteSchemaV27 = (db: Database) => createSchema(db, v27);

export const createSqliteSchemaV28 = (db: Database) => createSchema(db, v28);

export const createSqliteSchemaV29 = (db: Database) => createSchema(db, v29);

export const createSqliteSchemaV30 = (db: Database) => createSchema(db, v30);

export const createSqliteSchemaV31 = (db: Database) => createSchema(db, v31);

export const createSqliteSchemaV32 = (db: Database) => createSchema(db, v32);

export const createSqliteSchemaV33 = (db: Database) => createSchema(db, v33);

export const createSqliteSchemaV34 = (db: Database) => createSchema(db, v34);

export const createSqliteSchemaV35 = (db: Database) => createSchema(db, v35);

export const createSqliteSchemaV36 = (db: Database) => createSchema(db, v36);

export const createSqliteSchemaV37 = (db: Database) => createSchema(db, v37);

export const createSqliteSchemaV38 = (db: Database) => createSchema(db, v38);

export const createSqliteSchemaV39 = (db: Database) => createSchema(db, v39);

export const createSqliteSchemaV40 = (db: Database) => createSchema(db, v40);

export const createSqliteSchemaV41 = (db: Database) => createSchema(db, v41);

export const createSqliteSchemaV42 = (db: Database) => createSchema(db, v42);

export const createSqliteSchemaV43 = (db: Database) => createSchema(db, v43);

export const createSqliteSchemaV45 = (db: Database) => createSchema(db, v45);
