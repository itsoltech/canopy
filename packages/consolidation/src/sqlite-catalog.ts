import { Effect } from "effect";
import { isSqliteSchemaInternalTable } from "@canopy/db/sqlite-bootstrap";
import { extraProjectionTables } from "./sqlite-row.ts";
import { sqliteImportTables, coveredTables } from "./tables.ts";
import { consolidationError, consolidationDigest } from "./types.ts";
import type { Database, SelectedTable } from "./catalog.ts";

const sqliteCoveredTables = new Set([
  ...coveredTables,
  ...sqliteImportTables.map((t) => t.name),
  "canopy_database_identity",
  "canopy_postgres_import",
  // Snapshot membership expires with the reset lease. Only completed receipts travel.
  "bot_history_reset_turns",
  // Room history and execution authority belong to the gateway that admitted their audience.
  "bot_rooms",
  "bot_room_members",
  "bot_room_discussions",
  "bot_room_entries",
  "bot_room_jobs",
  "bot_room_snapshots",
  "bot_room_requests",
  "bot_room_harness_runs",
  "bot_room_thread_delegations",
  "bot_room_reply_intents",
  "bot_room_reply_triggers",
  "room_materials",
  "room_material_reads",
  // Finish decisions, outstanding reactions and their daily allowance belong to the issuing gateway.
  "finish_policies",
  "finish_checks",
  "finish_budget_reservations",
  // A release can span projects outside the transfer. Its evidence belongs to this gateway.
  "release_plans",
  "release_conditions",
  // Owner-wide activity belongs to the source backup, outside the selected threads.
  "owner_activity_days",
  "owner_activity_agents",
  "owner_activity_coverage",
  // External OAuth credentials and issuer configuration belong to the serving installation.
  "external_mcp_settings",
  "external_mcp_clients",
  "external_mcp_authorizations",
  "external_mcp_grants",
  "external_mcp_tokens",
]);

/** SQLite stores generated keys outside its writable column list. Foreign key components are ordered by seq. */
function sqliteColumns(sql: Database) {
  return sql<{
    table_name: string;
    name: string;
    type: string;
    hidden: number;
    pk: number;
  }>`SELECT t.name AS table_name,c.name,c.type,c.hidden,c.pk
    FROM main.sqlite_schema t JOIN pragma_table_xinfo(t.name) c WHERE t.type='table' ORDER BY t.name,c.cid`;
}

// Source identities follow the transfer policy. In SQLite bot_messages uses its sequence
// as rowid and enforces the stable message UUID with a separate UNIQUE constraint.
const transferKeys = new Map([
  ["bot_messages", ["id"]],
  ["agent_memory_scopes", ["owner_user_id", "scope_key"]],
  ["worktree_settings", ["owner_user_id", "project_id", "worker_id"]],
]);

export function sqliteCatalog(sql: Database) {
  return Effect.gen(function* () {
    const columns = yield* sqliteColumns(sql);

    if (columns.some(({ table_name: name }) => !sqliteCoveredTables.has(name) && !isSqliteSchemaInternalTable(name)))
      return yield* Effect.fail(
        consolidationError("The SQLite database contains a table without a consolidation policy."),
      );

    const foreign = yield* sql<{ table_name: string; id: number; target: string; col: string; ref: string }>`
      SELECT t.name AS table_name,f.id,f."table" AS target,f."from" AS col,f."to" AS ref
      FROM main.sqlite_schema t JOIN pragma_foreign_key_list(t.name) f WHERE t.type='table' ORDER BY t.name,f.id,f.seq`;

    const selected: SelectedTable[] = [];

    for (const spec of sqliteImportTables) {
      const fields = columns.filter((c) => c.table_name === spec.name);

      const key =
        transferKeys.get(spec.name) ??
        fields
          .filter((c) => c.pk)
          .sort((a, b) => a.pk - b.pk)
          .map((c) => c.name);

      if (!fields.length || !key.length)
        return yield* Effect.fail(consolidationError("The consolidation catalog contains an unknown SQLite layout."));
      const keys = new Map<number, SelectedTable["foreignKeys"][number]>();

      for (const row of foreign.filter((f) => f.table_name === spec.name)) {
        const fk = keys.get(row.id) ?? {
          name: String(row.id),
          target: row.target,
          columns: [],
          references: [],
          deferrable: false,
          deferred: false,
        };

        fk.columns.push(row.col);
        fk.references.push(row.ref);
        keys.set(row.id, fk);
      }

      const merge =
        spec.name === "user_settings" && spec.merge
          ? { ...spec.merge, update: [...spec.merge.update, "inactivity_archive_changed_at"] }
          : spec.merge;

      selected.push({
        ...spec,
        filter: spec.sqliteFilter ?? spec.filter,
        ...(merge && { merge }),
        sqlite: true,
        columns: fields.map((c) => c.name),
        types: fields.map((c) => c.type),
        written: fields.filter((c) => !c.hidden).map((c) => c.name),
        key,
        foreignKeys: [...keys.values()],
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

    if (signature !== "407b95bd7416a0c68740a694b7bf59e70532328f9a076db9a88e806e3ec667e1")
      return yield* Effect.fail(
        consolidationError("The SQLite consolidation schema has unsupported columns or foreign keys."),
      );

    return { selected, signature };
  });
}

export function sqliteProjectedSchema(sql: Database, selected: readonly SelectedTable[]) {
  return Effect.gen(function* () {
    const columns = yield* sqliteColumns(sql);

    const extra = {
      ...extraProjectionTables,
      users: ["id", "email", "disabled_at"],
      computer_identity: ["owner_user_id", "node_id", "name", "certificate"],
      gateway_relocation_fence: ["singleton", "operation_id", "state"],
    };

    const shapes = [
      ...selected,
      ...Object.entries(extra).map(([name, columns]) => ({
        name,
        columns,
        types: columns.map((c) => (c === "singleton" ? "INTEGER" : "TEXT")),
      })),
    ];

    const required = new Set(shapes.map((t) => t.name));

    const objects = yield* sql<{
      name: string;
      type: string;
    }>`SELECT name,type FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*'`;

    if (
      objects.some((o) => o.type !== "index" && (o.type !== "table" || !required.has(o.name))) ||
      [...required].some((name) => !columns.some((c) => c.table_name === name))
    )
      return yield* Effect.fail(
        consolidationError("The staging database must contain only an owner-scoped projection."),
      );

    const relations = yield* sql<{
      name: string;
      type: string;
      strict: number;
    }>`SELECT name,type,strict FROM pragma_table_list WHERE schema='main' AND name NOT GLOB 'sqlite_*'`;

    if (relations.some((r) => r.type !== "table" || !r.strict))
      return yield* Effect.fail(consolidationError("The projection contains an unsupported SQLite relation."));

    for (const table of shapes) {
      const shape = columns.filter((c) => c.table_name === table.name);

      if (
        shape.length !== table.columns.length ||
        shape.some((c, i) => c.name !== table.columns[i] || c.type !== table.types[i] || c.hidden)
      )
        return yield* Effect.fail(consolidationError("The staged SQLite column layout differs from the release."));
    }
  });
}
