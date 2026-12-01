import { createHash } from "node:crypto";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { CommandSchema, RunBotTurnSchema, type Command } from "@canopy/contracts";
import { Array as Arr, Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

export interface StoredCommand {
  payload: Uint8Array;
  tool_payload: Uint8Array | null;
}

// Each definition encodes a RunBotTurn containing exactly one repeated tool field.
// Concatenating the fields reconstructs the list, including duplicate entries and unknown fields.
export const packedBotTools = (id: "c.id" | "s.id") =>
  `(SELECT CAST(group_concat(d.payload,x'' ORDER BY r.ordinal) AS BLOB)
    FROM bot_command_tools r JOIN bot_tool_definitions d ON d.id=r.definition_id WHERE r.command_id=${id})`;

export const commandToolColumn = (sql: SqlClient.SqlClient) =>
  isSqlite(sql) ? sql`CASE WHEN c.kind='runBotTurn' THEN ${sql.unsafe(packedBotTools("c.id"))} END` : sql`NULL`;

export function readCommand({ payload, tool_payload }: StoredCommand) {
  const command = fromBinary(CommandSchema, payload);

  if (tool_payload) {
    if (command.kind.case !== "runBotTurn") throw new Error("Stored tool definitions require a bot command");
    command.kind.value.tools = fromBinary(RunBotTurnSchema, tool_payload).tools;
  }

  return command;
}

function splitCommand(command: Command) {
  const kind = command.kind;

  if (kind.case !== "runBotTurn" || !kind.value.tools.length) return;
  const payload = toBinary(CommandSchema, { ...command, kind: { ...kind, value: { ...kind.value, tools: [] } } });

  const definitions = kind.value.tools.map((tool) => {
    const field = toBinary(RunBotTurnSchema, create(RunBotTurnSchema, { tools: [tool] }));

    return { digest: createHash("sha256").update(field).digest("hex"), payload: field };
  });

  return { payload, definitions };
}

function saveDefinitions(
  sql: SqlClient.SqlClient,
  id: string,
  split: ReturnType<typeof splitCommand>,
  wireSize: number,
) {
  return Effect.gen(function* () {
    if (!split) {
      yield* sql`DELETE FROM bot_command_tool_storage WHERE command_id=${id}`;

      return;
    }

    // Bound SQLite's parameter count for large catalogs. The order lives in the reference table.
    let offset = 0;

    for (const chunk of Arr.chunksOf(split.definitions, 256)) {
      yield* sql`INSERT INTO bot_tool_definitions ${sql.insert(chunk)} ON CONFLICT(digest) DO NOTHING`;
      yield* sql`INSERT INTO bot_command_tools(command_id,ordinal,definition_id)
        SELECT ${id},${offset}+j.key,d.id FROM json_each(${JSON.stringify(chunk.map((d) => d.digest))}) j
        JOIN bot_tool_definitions d ON d.digest=j.value`;
      offset += chunk.length;
    }

    yield* sql`UPDATE bot_command_tool_storage SET wire_size=${wireSize} WHERE command_id=${id}`;
  });
}

/** The outbox row and its immutable dictionary references must commit together, including on an idempotent retry. */
export function insertCommand(
  sql: SqlClient.SqlClient,
  command: Command,
  insert: (bytes: Uint8Array) => Effect.Effect<readonly { id: string }[], SqlError.SqlError>,
) {
  const full = toBinary(CommandSchema, command);

  if (!isSqlite(sql) || command.kind.case !== "runBotTurn") return insert(full).pipe(Effect.asVoid);
  const split = splitCommand(command);

  return sql.withTransaction(
    Effect.gen(function* () {
      const [row] = yield* insert(split?.payload ?? full);

      if (row) yield* saveDefinitions(sql, row.id, split, full.length);
    }),
  );
}

function splitLegacy(payload: Uint8Array) {
  // Keep opaque historical payloads intact if this gateway cannot reproduce their wire encoding.
  try {
    const command = fromBinary(CommandSchema, payload);

    if (Buffer.compare(payload, toBinary(CommandSchema, command)) === 0) return splitCommand(command);
  } catch {
    // The original bytes remain available to their usual consumer.
  }

  return undefined;
}

/** Called inside the maintenance transaction. Progress survives restarts and payload replacement. */
export function compactBotCommands(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return 0;

    // A detached command on an installation-wide worker has no owner binding left.
    // Any maintenance pass can convert those bytes without exposing them.
    // Budget the inline blobs by length before fetching them. A single oversized command must still advance.
    const rows = yield* sql<{ id: string; payload: Uint8Array }>`WITH candidates AS MATERIALIZED (
      SELECT c.id,length(c.payload) AS bytes
      FROM bot_command_tool_storage p CROSS JOIN worker_commands c ON c.id=p.command_id
      JOIN workers w ON w.id=c.worker_id WHERE p.wire_size IS NULL AND coalesce(w.owner_user_id,
        (SELECT b.owner_user_id FROM bot_harness_turns h JOIN bots b ON b.id=h.bot_id WHERE h.command_id=c.id),
        ${owner})=${owner}
      ORDER BY p.command_id LIMIT 4
    ), batch AS (
      SELECT id,row_number() OVER by_id AS position,sum(bytes) OVER by_id AS total_bytes
      FROM candidates WINDOW by_id AS (ORDER BY id)
    )
    SELECT c.id,c.payload FROM batch JOIN worker_commands c ON c.id=batch.id
    WHERE batch.position=1 OR batch.total_bytes<=1048576`;

    for (const row of rows) {
      const split = splitLegacy(row.payload);

      if (split) yield* sql`UPDATE worker_commands SET payload=${split.payload} WHERE id=${row.id}`;
      yield* saveDefinitions(sql, row.id, split, row.payload.length);
    }

    return rows.length;
  });
}
