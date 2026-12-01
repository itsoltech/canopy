import type { SQL } from "bun";
import type { Database } from "bun:sqlite";
import { isSqliteSchemaInternalTable, POSTGRES_BASELINE_MIGRATION } from "../sqlite-schema/index.ts";

export class ImportError extends Error {}

export function identifier(name: string) {
  return '"' + name.replaceAll('"', '""') + '"';
}

interface SourceColumn {
  table_name: string;
  name: string;
  pg_type: string;
  generated: boolean;
  primary_key: boolean;
}

export interface Column {
  name: string;
  storage: "INTEGER" | "BLOB" | "REAL" | "TEXT";
  expression: string;
  generated: boolean;
  timestamp: boolean;
  array: boolean;
}

export interface Table {
  name: string;
  columns: Column[];
  key: number[];
}

function representation(name: string, type: string): Pick<Column, "storage" | "expression"> {
  const col = identifier(name);

  switch (type) {
    case "bool":
      return { storage: "INTEGER", expression: `${col}::integer::bigint` };
    case "int2":
    case "int4":
    case "int8":
      return { storage: "INTEGER", expression: `${col}::bigint` };
    case "bytea":
      return { storage: "BLOB", expression: col };
    case "float8":
      return { storage: "REAL", expression: col };
    case "timestamptz":
      return {
        storage: "TEXT",
        expression: `CASE WHEN ${col} IS NULL THEN NULL
          WHEN NOT isfinite(${col}) THEN ${col}::text
          WHEN ${col} >= '0001-01-01 00:00:00+00' AND ${col} < '10000-01-01 00:00:00+00'
          THEN to_char(${col} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') ELSE 'unsupported' END`,
      };
    case "_text":
    case "_uuid":
      // Application arrays are lists. A nonstandard PG lower bound cannot survive JSON encoding.
      return {
        storage: "TEXT",
        expression: `CASE WHEN ${col} IS NULL OR cardinality(${col}) = 0
          OR NOT EXISTS (SELECT FROM generate_series(1,array_ndims(${col})) d WHERE array_lower(${col},d) <> 1)
          THEN array_to_json(${col})::text ELSE 'unsupported' END`,
      };
    case "jsonb":
    case "numeric":
    case "uuid":
    case "text":
    case "varchar":
    case "tsvector":
      return { storage: "TEXT", expression: `${col}::text` };
    default:
      throw new ImportError("Unsupported PostgreSQL column type in the Canopy database");
  }
}

interface TargetColumn {
  name: string;
  type: string;
  hidden: number;
}

export function targetTables(db: Database) {
  return db
    .query<{ name: string }, []>("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
    .all()
    .map((row) => row.name)
    .filter(
      (name) =>
        !isSqliteSchemaInternalTable(name) && name !== "canopy_database_identity" && name !== "canopy_postgres_import",
    );
}

const sourceCatalogSignatures = new Map([
  [243, "f3023d49587b13d2f8eef62325566aa7ea9f82c5e0669c499d1c3831b8741b70"],
  // 0244 updates Atlassian credentials and endpoints without changing the table layout.
  [244, "f3023d49587b13d2f8eef62325566aa7ea9f82c5e0669c499d1c3831b8741b70"],
  [245, "9f0fac8ff9b5ebbbbb3e1ac30e2b312df84da2089bb0a858a0dafdc1ab6ebc32"],
  [246, "693a912e5d4a038a09a2c4740ae0ce8c464cfa00fe7fddd8e21f3ce83ce5a6f5"],
]);

// Independently measured on isolated PostgreSQL catalogs migrated to each release.
export async function checkSourceCatalog(source: SQL, version: number) {
  const expected = sourceCatalogSignatures.get(version);

  if (!expected) {
    if (version === POSTGRES_BASELINE_MIGRATION) throw new ImportError("Unrecognized PostgreSQL import baseline");

    return;
  }

  const [shape] = await source<{ signature: string }[]>`SELECT encode(sha256(convert_to(string_agg(
    json_build_array(c.relname, a.attname, t.typname, a.atttypmod, a.attnotnull, a.attgenerated::text, a.attidentity::text,
    coalesce((SELECT array_position(i.indkey::smallint[],a.attnum)+1 FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary),0))::text,
    E'\\n' ORDER BY c.relname COLLATE "C", a.attnum), 'UTF8')), 'hex') AS signature
  FROM pg_class c JOIN pg_attribute a ON c.oid=a.attrelid JOIN pg_type t ON t.oid=a.atttypid
  WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped`;

  if (shape?.signature !== expected)
    throw new ImportError("PostgreSQL application columns do not match the Canopy import baseline");
}

export async function readCatalog(source: SQL, db: Database, names: string[]): Promise<Table[]> {
  await checkSourceCatalog(source, POSTGRES_BASELINE_MIGRATION);

  const sourceNames = await source<{ name: string }[]>`SELECT relname AS name FROM pg_catalog.pg_class
    WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','f','m') ORDER BY relname`;

  if (sourceNames.length !== names.length || sourceNames.some(({ name }) => !names.includes(name)))
    throw new ImportError("The PostgreSQL table set does not match the Canopy SQLite baseline");

  const sourceColumns = await source<SourceColumn[]>`
    SELECT c.relname AS table_name, a.attname AS name, t.typname AS pg_type, a.attgenerated <> '' AS generated,
      EXISTS(SELECT FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary
        AND a.attnum=ANY(i.indkey)) AS primary_key
    FROM pg_class c JOIN pg_attribute a ON c.oid=a.attrelid JOIN pg_type t ON t.oid=a.atttypid
    WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
      AND t.typnamespace='pg_catalog'::regnamespace
    ORDER BY c.relname, a.attnum`;

  return names.map((name) => {
    const native = sourceColumns.filter((c) => c.table_name === name);
    const target = db.query<TargetColumn, [string]>("SELECT name, type, hidden FROM pragma_table_xinfo(?)").all(name);

    if (target.length !== native.length || !native.length) throw new ImportError(`Column count mismatch in ${name}`);

    const columns = native.map((c) => {
      const corresponding = target.find((t) => t.name === c.name);
      const representationOfColumn = representation(c.name, c.pg_type);

      if (corresponding?.type !== representationOfColumn.storage || Boolean(corresponding.hidden) !== c.generated)
        throw new ImportError(`Column layout mismatch in ${name}`);

      return {
        name: c.name,
        generated: c.generated,
        timestamp: c.pg_type === "timestamptz",
        array: c.pg_type.startsWith("_"),
        ...representationOfColumn,
      };
    });

    const key = native.flatMap((c, i) =>
      c.primary_key || (name === "worktree_settings" && ["owner_user_id", "project_id", "worker_id"].includes(c.name))
        ? [i]
        : [],
    );

    if (!key.length) throw new ImportError(`Missing stable row identity in ${name}`);

    return { name, columns, key };
  });
}
