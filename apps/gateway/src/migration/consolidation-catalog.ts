import { pathToFileURL, fileURLToPath } from "node:url";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { sqlitePath } from "./migration-database.ts";
import { databaseUrl } from "../database-credentials.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { sqliteCatalog, sqliteProjectedSchema } from "./consolidation-sqlite-catalog.ts";
import { POSTGRES_MAX_MESSAGE_BYTES } from "@canopy/db";
import { POSTGRES_BASELINE_MIGRATION } from "@canopy/db/sqlite-bootstrap";
import { PgClient } from "@effect/sql-pg";
import { Effect, Redacted } from "effect";
import type { SqlClient } from "effect/sql";
import {
  BOT_PARKED_MIGRATION,
  BOT_SKILLS_MIGRATION,
  GITHUB_AGENT_ACCESS_MIGRATION,
  BOT_TRIGGERS_MIGRATION,
  coveredTables,
  importTables,
  MESSENGER_PROVIDERS_MIGRATION,
  SLACK_CONTEXT_MIGRATION,
  THREAD_TRANSFERS_MIGRATION,
  type ImportTable,
} from "./consolidation-tables.ts";
import { consolidationDigest, consolidationError } from "./consolidation-types.ts";

const INACTIVITY_ARCHIVE_MIGRATION = 239;

// Newest first. Only reviewed columns and foreign keys may enter a consolidation projection.
const catalogSignatures: readonly (readonly [migration: number, signature: string])[] = [
  [246, "1c861e76e09051e1ff1aaaa15de08e046fc2570560bbbf8fed40b247d9f6b3ae"],
  [245, "ed97696b17ec745f9d480d567a62280a9f0185a32e25314a65ef5831cbd7c7b9"],
  [243, "26363fb3ba2fb14124b83d0b7d176dc3fbe0570d13a15df88c95b785bdb597c1"],
  [241, "73c5c1419c8dd80c59fb6a4071d38d6348bb39fc25309baca41479d2ecb537f8"],
  [INACTIVITY_ARCHIVE_MIGRATION, "bb805befbda847cea62b62d76dd4880c69c2f7101ce572f7bd9336e203f36cbd"],
  [238, "439c68774173c8d427f631b8092b5b1f031a4125f157538086badcd6ed862c79"],
  [236, "0a67c651345fd12bbdb44dcf0b195e37c40647b591297d460f7b56e3059d8fc8"],
  [GITHUB_AGENT_ACCESS_MIGRATION, "d7133a4d9d8a7271513c635c83f9f7bf2def65a62aecad2a73f7f7dd318fd715"],
  [BOT_SKILLS_MIGRATION, "d49868c27d8ebbc6fb4a79412452e4fefef8a52a8627a4b420f487a8ac81012a"],
  [BOT_TRIGGERS_MIGRATION, "e442e83b2a81b2ceb6c1c8c77baf3b2632e6cfc5359329988efbba729c5c019d"],
  [BOT_PARKED_MIGRATION, "0be8fc9f65d97b371caf94a63c142eb58e274ceb970eea6eb7437b666fca2815"],
  [THREAD_TRANSFERS_MIGRATION, "ee388aa01779429e258a7dbb1523b9049acbda77c627a9e46d5af22ba4f9da9b"],
  [MESSENGER_PROVIDERS_MIGRATION, "c685c576ed76dedeb581fe998bf1020a439ee2bde257aa23fd5bf2400235d5c5"],
  [SLACK_CONTEXT_MIGRATION, "1397f1da55d4fbd515d6f37e03688cd24158bc8db1f3b80fb4f4ddcf828a5e5c"],
  [216, "d9308c1a668ad42ea980e1afa7845a59aca8ec180f0e8b116b7a0fd14ebf8fed"],
  [214, "ec01736abf5e3a5ba0791405cf373c64a1fd9771e6ca11fd84128c98cd9793b0"],
];

export type Database = SqlClient.SqlClient;

export function consolidationDatabase(env: NodeJS.ProcessEnv) {
  const path = sqlitePath(env);

  return path ? pathToFileURL(path).href : databaseUrl(env);
}

export const sqliteDatabaseFile = (url: string) => (url.startsWith("file:") ? fileURLToPath(url) : undefined);

export const databaseLayer = (url: string, applicationName: string) =>
  url.startsWith("file:")
    ? sqliteLayer(fileURLToPath(url), { existing: true })
    : PgClient.layer({
        url: Redacted.make(url),
        applicationName,
        connectTimeout: "5 seconds",
        maxMessageSize: POSTGRES_MAX_MESSAGE_BYTES,
        startupParameters: { search_path: "pg_catalog,public" },
      });

export const ident = (identifier: string) => '"' + identifier.replaceAll('"', '""') + '"';
export const publicTable = (name: string, sql?: Database) => (sql && isSqlite(sql) ? "main." : "public.") + ident(name);

export const staged = (name: string, sql?: Database) =>
  (sql && isSqlite(sql) ? "temp." : "pg_temp.") + ident("cc_" + name);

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
  sqlite?: boolean;
  foreignKeys: ForeignKey[];
}

function columns(sql: Database) {
  return sql<TableColumns>`
      SELECT c.relname AS name, array_agg(a.attname::text ORDER BY a.attnum) AS columns,
        array_agg(format_type(a.atttypid,a.atttypmod) ORDER BY a.attnum) AS types,
        array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE a.attgenerated='') AS written,
        ARRAY(SELECT k.attname::text FROM pg_index i
          CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY p(n,position)
          JOIN pg_attribute k ON k.attrelid=c.oid AND k.attnum=p.n
          WHERE i.indrelid=c.oid AND i.indisprimary ORDER BY p.position) AS key
      FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
      WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped
      GROUP BY c.oid ORDER BY c.relname
    `;
}

export function checkProjectedSchema(sql: Database, selected: readonly SelectedTable[]) {
  if (isSqlite(sql)) return sqliteProjectedSchema(sql, selected);

  return Effect.gen(function* () {
    const source = yield* columns(sql);

    const required = new Set([
      ...selected.map(({ name }) => name),
      "users",
      "computer_identity",
      "gateway_relocation_fence",
      "config_items",
      "computer_redirects",
      "consolidation_export_secrets",
      "consolidation_export_blockers",
    ]);

    if (source.some(({ name }) => !required.has(name) && name !== "schema_migrations"))
      return yield* Effect.fail(
        consolidationError("The staging database must contain a scoped consolidation projection."),
      );

    for (const name of required) {
      if (!source.some((row) => row.name === name))
        return yield* Effect.fail(consolidationError("The consolidation projection is missing a required table."));
    }

    for (const table of selected) {
      const shape = source.find(({ name }) => name === table.name);

      if (
        !shape ||
        table.columns.some((column, index) => shape.types[shape.columns.indexOf(column)] !== table.types[index])
      )
        return yield* Effect.fail(
          consolidationError("The consolidation projection has an incompatible column layout."),
        );
    }
  });
}

/** Column, primary key and FK metadata is checked before creating any staging relations. */
export function consolidationCatalog(sql: Database) {
  if (isSqlite(sql)) return sqliteCatalog(sql);

  return Effect.gen(function* () {
    const [{ id } = { id: 0 }] = yield* sql<{
      id: number;
    }>`SELECT max(migration_id) AS id FROM public.schema_migrations`;

    if (id < 214) return yield* Effect.fail(consolidationError("Both databases must have migration 0214 or newer."));

    if (id > POSTGRES_BASELINE_MIGRATION)
      return yield* Effect.fail(
        consolidationError("The consolidation source uses a newer migration than this release."),
      );

    const tables = yield* columns(sql);

    const unknownTable = tables.find(({ name }) => !coveredTables.has(name));

    if (unknownTable)
      return yield* Effect.fail(consolidationError("The database contains a table without a consolidation policy."));

    const foreign = yield* sql<ForeignKey & { table: string }>`
      SELECT o.conname AS name,c.relname AS "table",d.relname AS target,o.condeferrable AS deferrable,
        o.condeferred AS deferred,
        ARRAY(SELECT a.attname::text FROM unnest(o.conkey) WITH ORDINALITY p(n,position)
          JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=p.n ORDER BY p.position) AS columns,
        ARRAY(SELECT a.attname::text FROM unnest(o.confkey) WITH ORDINALITY p(n,position)
          JOIN pg_attribute a ON a.attrelid=d.oid AND a.attnum=p.n ORDER BY p.position) AS references
      FROM pg_constraint o JOIN pg_class c ON c.oid=o.conrelid JOIN pg_class d ON d.oid=o.confrelid
      WHERE c.relnamespace='public'::regnamespace AND d.relnamespace='public'::regnamespace AND o.contype='f'
      ORDER BY c.relname,o.conname
    `;

    const selected: SelectedTable[] = [];

    for (const spec of importTables) {
      const table = tables.find(({ name }) => name === spec.name);

      if (!table && spec.sinceMigration && id < spec.sinceMigration) continue;
      const key = spec.name === "worktree_settings" ? ["owner_user_id", "project_id", "worker_id"] : table?.key;

      if (!table || !key?.length)
        return yield* Effect.fail(consolidationError("A consolidation table has a missing row key or is unavailable."));

      // Choosing the source's settings also adopts the clock for its inactivity policy.
      const merge =
        spec.name === "user_settings" && id >= INACTIVITY_ARCHIVE_MIGRATION && spec.merge
          ? { ...spec.merge, update: [...spec.merge.update, "inactivity_archive_changed_at"] }
          : spec.merge;

      selected.push({
        ...table,
        ...spec,
        ...(merge && { merge }),
        key,
        foreignKeys: foreign.filter(({ table }) => table === spec.name),
      });
    }

    const signature = consolidationDigest(
      JSON.stringify(
        selected.map(({ name, columns, types, written, key, foreignKeys }) => ({
          name,
          columns,
          types,
          written,
          key,
          foreignKeys,
        })),
      ),
    );

    const expected = catalogSignatures.find(([migration]) => id >= migration);

    if (signature !== expected?.[1])
      return yield* Effect.fail(
        consolidationError("The consolidation schema has unsupported columns or foreign keys."),
      );

    return { selected, signature };
  });
}

export function keySql(alias: string, table: SelectedTable) {
  if (table.sqlite) return `json_array(${table.key.map((k) => `CAST(${alias}.${ident(k)} AS TEXT)`).join(",")})`;

  return `jsonb_build_array(${table.key.map((key) => alias + "." + ident(key) + "::text").join(",")})::text`;
}

export function sameKey(left: string, right: string, table: SelectedTable) {
  return table.key.map((key) => `${left}.${ident(key)} IS NOT DISTINCT FROM ${right}.${ident(key)}`).join(" AND ");
}
