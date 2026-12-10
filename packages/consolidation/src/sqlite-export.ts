import { packedBotTools, readCommand } from "@canopy/db/stored-command";
import { fromBinary, toBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { Database as NativeDatabase } from "bun:sqlite";
import { open } from "node:fs/promises";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import {
  POSTGRES_BASELINE_MIGRATION,
  SQLITE_SCHEMA_VERSION,
  sqliteStatus,
  registerSqliteSchemaFunctions,
} from "@canopy/db/sqlite-bootstrap";
import { CANOPY_VERSION } from "@canopy/domain/release/version";
import { certificateIdentity } from "@canopy/transport/computer-identity";
import { loadSecretsKey, decryptSecret } from "@canopy/db/secrets";
import { acquireSqliteLifecycle } from "@canopy/db/sqlite-lifecycle";
import { selectedOwner } from "./projection-source.ts";
import { consolidationCatalog, ident, keySql, type SelectedTable } from "./catalog.ts";
import { consolidationBlockers } from "./blockers.ts";
import {
  publishProjection,
  signProjection,
  projectionWriter,
  projectionArchive,
  projectionSecretsTable,
  projectionBlockersTable,
} from "./projection-format.ts";
import { consolidationError } from "./types.ts";

import { sqliteColumnValue, sqliteObject } from "./sqlite-row.ts";

type Writer = Awaited<ReturnType<typeof projectionWriter>>;

const replacements = new Map<string, Readonly<Record<string, string>>>(
  Object.entries({
    worker_commands: {
      payload: `lower(hex(CASE WHEN s.kind='runBotTurn' THEN
        canopy_export_command(s.payload,${packedBotTools("s.id")}) ELSE s.payload END))`,
    },
    workers: { capabilities: "'{}'", last_seen_at: "NULL" },
    connector_accounts: { tools: "'[]'", error: "NULL" },
    worker_configs: { applied_at: "NULL", applied_version: "NULL", applied_ok: "NULL", apply_report: "NULL" },
    worker_environments: { automatic_tags: "'[]'", supported: "0", report: "'{}'", reported_at: "NULL" },
    thread_secrets: { file_path: "NULL", applied_revision: "0" },
  }),
);

async function exportTable(db: NativeDatabase, table: SelectedTable, owner: string, writer: Writer) {
  const { name, secret, written } = table;

  if (name === "worker_model_catalogs" || name === "checkout_heads") return;

  if (name === "connector_project_grants") {
    const rows = db.query<
      { payload: string },
      [string]
    >(`SELECT DISTINCT json_object('account_id',g.account_id,'project_id',p.id) AS payload FROM connector_project_grants g
      JOIN connector_accounts a ON a.id=g.account_id JOIN projects p ON p.owner_user_id=a.owner_user_id AND p.kind='project'
      LEFT JOIN config_items c ON c.owner_user_id=p.owner_user_id AND c.kind='project' AND c.local_id=p.id AND c.unsupported=''
      LEFT JOIN config_aliases l ON l.owner_user_id=p.owner_user_id AND l.kind='project' AND l.alias_id=g.project_id
      WHERE a.owner_user_id=? AND a.connector_type<>'github_repository' AND coalesce(l.global_id,g.project_id)=coalesce(c.global_id,p.id)
      ORDER BY g.account_id,p.id`);

    for (const row of rows.iterate(owner)) await writer.write(name, row.payload);

    return;
  }

  const columns = table.columns.filter((c) => c !== secret && (written.includes(c) || table.key.includes(c)));

  const values = columns.map(
    (c) => replacements.get(name)?.[c] ?? sqliteColumnValue("s." + ident(c), table.types[table.columns.indexOf(c)]!),
  );

  const order = table.key.map((c) => "s." + ident(c)).join(",");

  const worker = ["project_workspaces", "worktrees", "workspace_copies"].includes(name)
    ? " AND EXISTS(SELECT 1 FROM workers w WHERE w.id=s.worker_id AND w.owner_user_id=?1)"
    : "";

  // Historical runBotTurn payloads can contain the entire room packet, even after its room was removed.
  const roomCommand =
    name === "worker_commands" ? " AND (s.kind<>'runBotTurn' OR NOT canopy_room_command(s.payload))" : "";

  const from = `FROM main.${ident(name)} s WHERE (${table.filter.replaceAll("$1", "?1")})${worker}${roomCommand}`;

  for (const row of db
    .query<{ payload: string }, [string]>(
      `SELECT ${sqliteObject(columns, values)} AS payload ${from} ORDER BY ${order}`,
    )
    .iterate(owner))
    await writer.write(name, row.payload);

  if (secret) {
    const column = "s." + ident(secret);

    const markers = db.query<
      { payload: string },
      [string]
    >(`SELECT json_object('table_name','${name}','column_name','${secret}','source_key',CAST(${keySql("s", table)} AS TEXT)||'',
      'envelope_sha256',canopy_sha256(${column})) AS payload ${from} AND ${column} IS NOT NULL ORDER BY ${order}`);

    for (const row of markers.iterate(owner)) await writer.write(projectionSecretsTable, row.payload);
  }
}

export function sqliteSourceFence(db: NativeDatabase, operation: string, committed: boolean) {
  if (
    !db
      .query(
        "SELECT 1 FROM gateway_relocation_fence WHERE singleton AND operation_id=? AND (state='drained' OR (state='committed' AND ?))",
      )
      .get(operation, committed ? 1 : 0)
  )
    throw consolidationError("Keep the matching source gateway offline and drain it before finalizing the projection.");
}

export async function exportSqliteProjection(
  path: string,
  env: NodeJS.ProcessEnv,
  directory: string,
  operationId: string,
  offline: boolean,
) {
  using _lease = offline ? acquireSqliteLifecycle(path) : undefined;

  if (sqliteStatus(path) !== "ready") throw consolidationError("The gateway SQLite database is missing.");

  const { catalog, blockers } = await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        return {
          catalog: yield* consolidationCatalog(sql),
          blockers: (owner: string) => consolidationBlockers(sql, owner).compile(),
        };
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );

  using db = new NativeDatabase(path, { readonly: true });
  registerSqliteSchemaFunctions(db);
  db.function("canopy_room_command", { deterministic: true }, (payload: Uint8Array) => {
    const { kind } = fromBinary(CommandSchema, payload);

    return Number(kind.case === "runBotTurn" && !!kind.value.room);
  });
  db.function("canopy_export_command", { deterministic: true }, (payload: Uint8Array, tools: Uint8Array | null) =>
    tools ? toBinary(CommandSchema, readCommand({ payload, tool_payload: tools })) : payload,
  );
  // One read snapshot. An online preview permits normal gateway writes throughout the export.
  db.exec("PRAGMA foreign_keys=ON; BEGIN");

  if (offline) sqliteSourceFence(db, operationId, false);

  const identity = db
    .query<
      {
        owner_user_id: string;
        email: string;
        node_id: string;
        name: string;
        certificate: string;
        private_key: Uint8Array;
      },
      [string]
    >(
      "SELECT i.owner_user_id,u.email,i.node_id,i.name,i.certificate,i.private_key FROM computer_identity i JOIN users u ON u.id=i.owner_user_id WHERE u.disabled_at IS NULL AND u.email=?",
    )
    .get(selectedOwner(env));

  if (!identity) throw consolidationError("Check the selected owner and linked computer identity.");
  const { nodeId, certificate } = certificateIdentity(identity.certificate);
  const privateKey = createPrivateKey(decryptSecret(loadSecretsKey(env), identity.private_key));

  if (nodeId !== identity.node_id || !new X509Certificate(certificate).checkPrivateKey(privateKey))
    throw consolidationError("The source identity does not match.");
  const owner = identity.owner_user_id;
  const file = await open(projectionArchive(directory), "wx", 0o600);

  try {
    const writer = await projectionWriter(file, {
      format: "canopy-consolidation-1",
      version: CANOPY_VERSION,
      operationId,
      catalogSignature: catalog.signature,
      database: { sqliteSchemaVersion: SQLITE_SCHEMA_VERSION, schemaMigration: POSTGRES_BASELINE_MIGRATION },
      source: { nodeId, ownerUserId: owner, ownerEmail: identity.email, name: identity.name, certificate },
      fence: offline ? "drained" : null,
    });

    const configs = db.query<
      { owner_user_id: string; kind: string; local_id: string; global_id: string },
      [string, string]
    >(`SELECT c.owner_user_id,c.kind,c.local_id,c.global_id FROM config_items c JOIN projects p ON p.id=c.local_id AND p.owner_user_id=c.owner_user_id
      WHERE c.owner_user_id=? AND c.kind='project' AND c.home_node_id IN ('',?) ORDER BY c.global_id`);

    for (const row of configs.iterate(owner, nodeId)) await writer.write("config_items", JSON.stringify(row));

    const routes = db.query(
      "SELECT owner_user_id,kind,item_id,from_node_id,home_node_id,home_name,moved_at,basis FROM computer_redirects WHERE owner_user_id=?1 AND (from_node_id=?2 OR (home_node_id=?2 AND basis='local_move')) ORDER BY kind,item_id,from_node_id",
    );

    for (const row of routes.iterate(owner, nodeId)) await writer.write("computer_redirects", JSON.stringify(row));
    const [query, params] = blockers(owner);
    const report = db.query<{ kind: string; id: string; reason: string }, string[]>(query);

    for (const row of report.iterate(...params.map(String)))
      await writer.write(
        projectionBlockersTable,
        JSON.stringify({ table_name: row.kind, item_key: row.id, reason: row.reason }),
      );

    for (const table of catalog.selected) await exportTable(db, table, owner, writer);

    const manifest = await signProjection(directory, file, writer, privateKey);
    await publishProjection(directory);

    return manifest;
  } finally {
    await file.close();
  }
}
