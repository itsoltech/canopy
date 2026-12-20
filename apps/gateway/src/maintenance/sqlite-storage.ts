import { Database } from "bun:sqlite";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { sqliteStatus } from "@canopy/db/sqlite-bootstrap";
import { acquireSqliteLifecycle } from "@canopy/db/sqlite-lifecycle";

interface Allocation {
  databaseBytes: string;
  freeBytes: string;
  usedBytes: string;
}

interface Relation {
  table: string;
  tableBytes: string;
  indexBytes: string;
  totalBytes: string;
}

/** All three counts come from the same SQLite snapshot, including pages still in the WAL. */
function allocation(db: Database) {
  const size = db
    .query<Allocation, []>(`
    SELECT CAST(p.page_count * s.page_size AS TEXT) AS databaseBytes,
           CAST(f.freelist_count * s.page_size AS TEXT) AS freeBytes,
           CAST((p.page_count - f.freelist_count) * s.page_size AS TEXT) AS usedBytes
    FROM pragma_page_count p, pragma_page_size s, pragma_freelist_count f`)
    .get();

  if (!size) throw new Error("Missing SQLite page statistics.");

  return size;
}

/** The summary reads only page counters. A table breakdown walks every B-tree, even on a quiet server. */
export function inspectSqliteStorage(path: string, summary: boolean, installationId?: string) {
  requireDatabase(path, installationId);
  using db = new Database(path, { readonly: true });

  return db
    .transaction(() => {
      const size = allocation(db);

      if (summary) return size;

      const relations = db
        .query<Relation, []>(`
      SELECT s.tbl_name AS "table",
        CAST(sum(CASE WHEN s.type='table' THEN d.pgsize ELSE 0 END) AS TEXT) AS tableBytes,
        CAST(sum(CASE WHEN s.type='index' THEN d.pgsize ELSE 0 END) AS TEXT) AS indexBytes,
        CAST(sum(d.pgsize) AS TEXT) AS totalBytes
      FROM dbstat('main',1) d JOIN sqlite_schema s ON s.name=d.name
      GROUP BY s.tbl_name ORDER BY sum(d.pgsize) DESC,s.tbl_name`)
        .all();

      return { ...size, relations };
    })
    .deferred();
}

export async function reclaimSqliteStorage(path: string, installationId?: string) {
  using _lease = acquireSqliteLifecycle(path);
  const before = inspectSqliteStorage(path, true, installationId);
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) => sql`VACUUM`).pipe(
      Effect.provide(sqliteLayer(path, { existing: true, readConnections: 0 })),
    ),
  );
  const after = inspectSqliteStorage(path, true, installationId);

  return { reclaimed: "database", before, after };
}

function requireDatabase(path: string, installationId?: string) {
  if (sqliteStatus(path, installationId) !== "ready") throw new Error("The authoritative SQLite database is missing.");
}
