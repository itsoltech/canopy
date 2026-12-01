import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { sqliteStatus } from "@canopy/db/sqlite-bootstrap";
import { acquireSqliteLifecycle } from "../migration/sqlite-lifecycle.ts";

/** SQLite reclaims free pages across the whole database. Measuring the allocation for
 * each B-tree does not require decoding any stored rows or attachment contents. */
export function inspectSqliteStorage(path: string) {
  requireDatabase(path);

  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const [db] = yield* sql<{ databaseBytes: string; freeBytes: string }>`
      SELECT CAST(p.page_count * s.page_size AS TEXT) AS databaseBytes,
             CAST(f.freelist_count * s.page_size AS TEXT) AS freeBytes
      FROM pragma_page_count p, pragma_page_size s, pragma_freelist_count f`;

      const relations = yield* sql<{ table: string; tableBytes: string; indexBytes: string; totalBytes: string }>`
      SELECT s.tbl_name AS "table",
        CAST(sum(CASE WHEN s.type='table' THEN d.pgsize ELSE 0 END) AS TEXT) AS tableBytes,
        CAST(sum(CASE WHEN s.type='index' THEN d.pgsize ELSE 0 END) AS TEXT) AS indexBytes,
        CAST(sum(d.pgsize) AS TEXT) AS totalBytes
      FROM dbstat('main',1) d JOIN sqlite_schema s ON s.name=d.name
      GROUP BY s.tbl_name ORDER BY sum(d.pgsize) DESC,s.tbl_name`;

      return { ...db, relations };
    }).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
}

export async function reclaimSqliteStorage(path: string) {
  requireDatabase(path);
  using _lease = acquireSqliteLifecycle(path);

  return await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`VACUUM`;

      return { reclaimed: "database" };
    }).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
}

function requireDatabase(path: string) {
  if (sqliteStatus(path) !== "ready") throw new Error("The authoritative SQLite database is missing.");
}
