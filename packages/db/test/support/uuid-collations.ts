import type { Database } from "bun:sqlite";
import { isSqliteSchemaInternalTable } from "../../src/sqlite-schema/index.ts";

/** SQLite exposes the effective collation of any column through an index that inherits it. */
export function uuidCollations(db: Database, columns: readonly { table_name: string; name: string }[]) {
  const keys: string[] = [];
  const tables = Map.groupBy(columns, (column) => column.table_name);
  const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';

  const inspect = db.query<{ name: string; coll: string }, []>(
    "SELECT name,coll FROM pragma_index_xinfo('inspect_collations') WHERE key",
  );

  for (const [table, fields] of tables) {
    db.exec(
      `CREATE INDEX inspect_collations ON ${quote(table)}(${fields.map((field) => quote(field.name)).join(",")})`,
    );

    for (const { name, coll } of inspect.all()) {
      if (coll === "NOCASE") keys.push(table + "." + name);
    }

    db.exec("DROP INDEX inspect_collations");
  }

  return keys.sort();
}

/** Check the actual key parts, including implicit primary keys and partial unique indexes. */
export function unexpectedIndexCollations(db: Database, uuidFields: readonly { field: string }[]) {
  const uuids = new Set(uuidFields.map((row) => row.field));

  const indexed = db
    .query<{ table_name: string; field: string; index_name: string; coll: string }, []>(`
    SELECT t.name AS table_name,t.name || '.' || x.name AS field,i.name AS index_name,x.coll FROM sqlite_schema t
    JOIN pragma_index_list(t.name) i
    JOIN pragma_index_xinfo(i.name) x
    WHERE t.type='table' AND x.key AND x.cid>=0`)
    .all();

  return indexed.filter(
    (entry) =>
      !isSqliteSchemaInternalTable(entry.table_name) && entry.coll !== (uuids.has(entry.field) ? "NOCASE" : "BINARY"),
  );
}
