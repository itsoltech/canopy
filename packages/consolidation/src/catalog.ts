import { pathToFileURL, fileURLToPath } from "node:url";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { sqlitePath } from "@canopy/db/migration-source";
import type { SqlClient } from "effect/sql";
import type { ImportTable } from "./tables.ts";
import { consolidationError } from "./types.ts";

export {
  sqliteCatalog as consolidationCatalog,
  sqliteProjectedSchema as checkProjectedSchema,
} from "./sqlite-catalog.ts";

export type Database = SqlClient.SqlClient;

export function consolidationDatabase(env: NodeJS.ProcessEnv) {
  const path = sqlitePath(env);

  if (!path) throw consolidationError("Select the SQLite database to consolidate.");

  return pathToFileURL(path).href;
}

export const sqliteDatabaseFile = (url: string) => fileURLToPath(url);

export const databaseLayer = (url: string) => sqliteLayer(sqliteDatabaseFile(url), { existing: true });

export const ident = (identifier: string) => '"' + identifier.replaceAll('"', '""') + '"';
export const publicTable = (name: string, _sql?: Database) => "main." + ident(name);
export const staged = (name: string, _sql?: Database) => "temp." + ident("cc_" + name);

interface ForeignKey {
  name: string;
  target: string;
  columns: string[];
  references: string[];
  deferrable: boolean;
  deferred: boolean;
}

interface TableColumns {
  name: string;
  columns: string[];
  types: string[];
  written: string[];
  key: string[];
}

export interface SelectedTable extends TableColumns, ImportTable {
  foreignKeys: ForeignKey[];
}

export function keySql(alias: string, table: SelectedTable) {
  return `json_array(${table.key.map((k) => `CAST(${alias}.${ident(k)} AS TEXT)`).join(",")})`;
}

export function sameKey(left: string, right: string, table: SelectedTable) {
  return table.key.map((key) => `${left}.${ident(key)} IS NOT DISTINCT FROM ${right}.${ident(key)}`).join(" AND ");
}
