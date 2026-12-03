import { Effect, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { ident, keySql, staged, type Database, type SelectedTable } from "@canopy/consolidation/catalog";
import { consolidationError, type ConsolidationBlocker, type ConsolidationInput } from "@canopy/consolidation/types";

// The source key records the original memory scope. The destination scope follows the
// project, worker, bot and conversation when those foreign keys are rebased.
const memoryScope = `CASE WHEN worker_id IS NOT NULL THEN 'worker:'||project_id||':'||worker_id
  WHEN project_id IS NOT NULL THEN 'project:'||project_id
  WHEN conversation_id IS NOT NULL THEN 'conversation:'||bot_id||':'||conversation_id||coalesce(':'||slack_context_epoch,'')
  ELSE 'bot:'||bot_id END`;

function stageTable(source: Database, target: Database, owner: string, table: SelectedTable) {
  return Effect.gen(function* () {
    const { name, secret, written } = table;

    const columns = table.columns.map(
      (c, i) =>
        ident(c) +
        " " +
        table.types[i] +
        (name === "agent_memory_scopes" && c === "scope_key" ? ` GENERATED ALWAYS AS (${memoryScope}) STORED` : ""),
    );

    yield* target.unsafe(
      `CREATE TEMP TABLE ${ident("cc_" + name)}(${columns.join(",")},__source_key TEXT,__has_secret INTEGER)`,
    );

    const key = keySql("s", table),
      src = "main." + ident(name),
      dest = staged(name, target);

    if (secret) {
      const [present] = yield* source.unsafe(`SELECT 1 FROM ${src} WHERE ${ident(secret)} IS NOT NULL LIMIT 1`);

      if (present) return yield* Effect.fail(consolidationError("The projection contains a source credential."));
    }

    const marker = secret
      ? `EXISTS(SELECT 1 FROM consolidation_export_secrets r WHERE r.table_name='${name}' AND r.column_name='${secret}' AND r.source_key=${key})`
      : "0";

    // Fetch attachment bodies individually. A stream chunk can otherwise hold dozens of large blobs.
    const fields = written.filter((c) => name !== "blobs" || c !== "data").map((c) => "s." + ident(c));
    const query = `SELECT ${fields.join(",")},${key} AS __source_key,${marker} AS __has_secret FROM ${src} s WHERE ${table.filter}`;
    const insert = [...written, "__source_key", "__has_secret"];
    let count = 0;
    yield* source.unsafe<Record<string, string | number | bigint | Uint8Array | null>>(query, [owner]).stream.pipe(
      Stream.runForEach((row) =>
        Effect.gen(function* () {
          if (name === "blobs") {
            const [blob] = yield* source<{
              data: Uint8Array | null;
            }>`SELECT data FROM blobs WHERE sha256=${String(row["sha256"])}`;

            row = { ...row, data: blob?.["data"] ?? null };
          }

          yield* target.unsafe(
            `INSERT INTO ${dest}(${insert.map(ident).join(",")}) VALUES(${insert.map(() => "?").join(",")})`,
            insert.map((c) => row[c]),
          );
          count++;
        }),
      ),
      Effect.provideService(SqlClient.SafeIntegers, true),
    );

    if (count)
      yield* target.unsafe(
        `CREATE INDEX temp.${ident("cc_index_" + name)} ON ${ident("cc_" + name)}(${table.key.map(ident).join(",")})`,
      );

    return count;
  });
}

export function stageSqliteConsolidation(
  source: Database,
  target: Database,
  input: ConsolidationInput,
  tables: readonly SelectedTable[],
) {
  return Effect.gen(function* () {
    const counts: Record<string, number> = {};
    const { ownerUserId, nodeId } = input.source;
    yield* target`CREATE TEMP TABLE cc_project_identity(id TEXT,global_id TEXT)`;
    yield* target`CREATE TEMP TABLE cc_merge(table_name TEXT,source_key TEXT,target_key TEXT,target_digest TEXT,source_id TEXT,target_id TEXT)`;
    yield* target`CREATE TEMP TABLE cc_redirect_edges(kind TEXT,item_id TEXT,from_node_id TEXT,home_node_id TEXT,home_name TEXT,moved_at TEXT)`;

    const projects = source<{
      id: string;
      global_id: string;
    }>`SELECT p.id,c.global_id FROM config_items c JOIN projects p ON p.id=c.local_id AND p.owner_user_id=c.owner_user_id
      WHERE c.owner_user_id=${ownerUserId} AND c.kind='project'`;

    yield* Stream.runForEach(
      projects.stream,
      (r) => target`INSERT INTO cc_project_identity VALUES(${r.id},${r.global_id})`,
    );

    const redirects = source<{
      kind: string;
      item_id: string;
      from_node_id: string;
      home_node_id: string;
      home_name: string;
      moved_at: string;
    }>`SELECT kind,item_id,from_node_id,home_node_id,home_name,moved_at FROM computer_redirects
      WHERE owner_user_id=${ownerUserId} AND (from_node_id=${nodeId} OR (home_node_id=${nodeId} AND basis='local_move'))`;

    yield* Stream.runForEach(
      redirects.stream,
      (r) =>
        target`INSERT INTO cc_redirect_edges VALUES(${r.kind},${r.item_id},${r.from_node_id},${r.home_node_id},${r.home_name},${r.moved_at})`,
    );
    let stagedSecrets = 0;

    for (const table of tables) {
      counts[table.name] = yield* stageTable(source, target, ownerUserId, table);

      if (!table.secret || !counts[table.name]) continue;

      const [row] = yield* target.unsafe<{ total: number }>(
        `SELECT count(*) AS total FROM ${staged(table.name, target)} WHERE __has_secret`,
      );

      stagedSecrets += row?.total ?? 0;
    }

    const [secrets] = yield* source<{ total: number }>`SELECT count(*) AS total FROM consolidation_export_secrets`;

    if (secrets?.total !== stagedSecrets)
      return yield* Effect.fail(consolidationError("Projected secret markers do not match the imported rows."));

    const blockers =
      yield* source<ConsolidationBlocker>`SELECT table_name AS "table",item_key AS key,reason FROM consolidation_export_blockers ORDER BY 1,2,3`;

    return { counts, blockers };
  });
}
