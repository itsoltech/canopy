import { Database as NativeDatabase } from "bun:sqlite";
import { closeSync, openSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteStatus, SQLITE_SCHEMA_VERSION, POSTGRES_BASELINE_MIGRATION } from "@canopy/db/sqlite-bootstrap";
import {
  consolidationCatalog,
  databaseLayer,
  ident,
  sqliteDatabaseFile,
  type SelectedTable,
} from "@canopy/consolidation/catalog";
import {
  requirePrivateProjectionDirectory,
  projectionFrames,
  type ProjectionManifest,
} from "@canopy/consolidation/projection-format";
import { consolidationError } from "@canopy/consolidation/types";

import { extraProjectionTables } from "@canopy/consolidation/sqlite-row";

function createTables(db: NativeDatabase, manifest: ProjectionManifest, tables: readonly SelectedTable[]) {
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL,disabled_at TEXT) STRICT;
    CREATE TABLE computer_identity(owner_user_id TEXT PRIMARY KEY,node_id TEXT NOT NULL,name TEXT NOT NULL,certificate TEXT NOT NULL) STRICT;
    CREATE TABLE gateway_relocation_fence(singleton INTEGER PRIMARY KEY,operation_id TEXT NOT NULL,state TEXT NOT NULL) STRICT;`);
  const { source } = manifest;
  db.query("INSERT INTO users VALUES(?,?,NULL)").run(source.ownerUserId, source.ownerEmail);
  db.query("INSERT INTO computer_identity VALUES(?,?,?,?)").run(
    source.ownerUserId,
    source.nodeId,
    source.name,
    source.certificate,
  );

  if (manifest.fence)
    db.query("INSERT INTO gateway_relocation_fence VALUES(1,?,?)").run(manifest.operationId, manifest.fence);

  for (const [name, columns] of Object.entries(extraProjectionTables))
    db.exec(`CREATE TABLE ${ident(name)}(${columns.map((c) => ident(c) + " TEXT NOT NULL").join(",")}) STRICT`);
  db.exec("CREATE UNIQUE INDEX cc_secret_marker ON consolidation_export_secrets(table_name,column_name,source_key)");

  for (const table of tables) {
    const definitions = table.columns.map((c, i) => ident(c) + " " + table.types[i]);

    if (table.secret) definitions.push("CHECK (" + ident(table.secret) + " IS NULL)");
    db.exec(`CREATE TABLE ${ident(table.name)}(${definitions.join(",")}) STRICT`);
    const key = table.key.map(ident).join(",");
    // worktree_settings permits absent project and worker scopes, which still identify a single row.
    const distinctKey = table.name === "worktree_settings" ? `json_array(${key})` : key;
    db.exec(`CREATE UNIQUE INDEX ${ident("cc_key_" + table.name)} ON ${ident(table.name)}(${distinctKey})`);
  }
}

/** Row frames are SQLite JSON. TEXT fields (including embedded documents) stay text, INTEGERs never pass through JS. */
export async function materializeSqliteProjection(
  staging: string,
  targetUrl: string,
  directory: string,
  manifest: ProjectionManifest,
) {
  const target = sqliteDatabaseFile(targetUrl);
  const targetVersion = manifest.database;

  if (
    !target ||
    target === staging ||
    sqliteStatus(target) !== "ready" ||
    !("sqliteSchemaVersion" in targetVersion) ||
    targetVersion.sqliteSchemaVersion !== SQLITE_SCHEMA_VERSION ||
    targetVersion.schemaMigration !== POSTGRES_BASELINE_MIGRATION
  )
    throw consolidationError("Use a separate SQLite staging database and a matching target release.");

  if (
    basename(staging) !== "gateway.sqlite" ||
    dirname(dirname(staging)) !== dirname(target) ||
    !basename(dirname(staging)).startsWith(".canopy-trial-")
  )
    throw consolidationError("Materialize the projection in a fresh, isolated migration trial directory.");

  await requirePrivateProjectionDirectory(dirname(staging));

  if ((await readdir(dirname(staging))).length) throw consolidationError("Use an empty projection trial directory.");

  const catalog = await Effect.runPromise(
    SqlClient.SqlClient.use(consolidationCatalog).pipe(
      Effect.provide(databaseLayer(targetUrl, "canopy-projection-target-catalog")),
    ),
  );

  if (catalog.signature !== manifest.catalogSignature)
    throw consolidationError("The projection schema differs from the target release.");
  closeSync(openSync(staging, "wx", 0o600));
  using db = new NativeDatabase(staging, { readwrite: true });
  db.exec("PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");

  try {
    createTables(db, manifest, catalog.selected);
    const insert = new Map<string, (payload: string) => void>();

    for (const table of [
      ...catalog.selected,
      ...Object.entries(extraProjectionTables).map(([name, columns]) => ({
        name,
        columns,
        types: columns.map(() => "TEXT"),
      })),
    ]) {
      const values = table.columns.map((c, i) => {
        const value = `json_extract(?1,'$.${c}')`;

        return table.types[i] === "BLOB" ? `unhex(${value})` : value;
      });

      const valid = table.columns.flatMap((c, i) => {
        const value = `json_extract(?1,'$.${c}')`;

        if ("secret" in table && c === table.secret) return [`${value} IS NULL`];

        if (table.types[i] === "BLOB")
          return [`(${value} IS NULL OR (json_type(?1,'$.${c}')='text' AND unhex(${value}) IS NOT NULL))`];

        return [];
      });

      const allowed = table.columns.map((c) => "'" + c + "'").join(",");
      const fields = `NOT EXISTS(SELECT 1 FROM json_each(?1) GROUP BY key HAVING key NOT IN (${allowed}) OR count(*)>1)`;
      const predicate = ["json_type(?1)='object'", fields, ...valid].join(" AND ");
      const stmt = db.prepare(`INSERT INTO ${ident(table.name)} SELECT ${values.join(",")} WHERE ${predicate}`);
      insert.set(table.name, (payload) => {
        if (stmt.run(payload).changes !== 1) throw consolidationError("The projection contains invalid row data.");
      });
    }

    for await (const row of projectionFrames(directory, manifest)) {
      const statement = insert.get(row.table);

      if (!statement) throw consolidationError("The archive contains a table without a consolidation policy.");
      statement(row.payload);
    }

    db.exec("COMMIT");
  } catch (error) {
    if (db.inTransaction) db.exec("ROLLBACK");
    throw error;
  }

  return manifest;
}
