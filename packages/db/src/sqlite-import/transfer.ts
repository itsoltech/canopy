import type { SQL } from "bun";
import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { restoreSqliteSequence } from "../sqlite-schema/index.ts";
import { identifier, ImportError, type Column, type Table } from "./catalog.ts";
import { copyRows } from "./copy-binary.ts";

type Cell = string | bigint | number | Uint8Array | null;

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decode(col: Column, buf: Buffer | null): Cell {
  if (buf === null) return null;

  switch (col.storage) {
    case "INTEGER":
      return buf.readBigInt64BE();
    case "BLOB":
      return buf;
    case "REAL": {
      const value = buf.readDoubleBE();

      if (Number.isNaN(value)) throw new ImportError("SQLite cannot preserve a PostgreSQL NaN");

      return value;
    }

    case "TEXT": {
      const text = decoder.decode(buf);

      if ((col.timestamp || col.array) && text === "unsupported")
        throw new ImportError("A PostgreSQL date or array is outside the supported Canopy range");

      return text;
    }
  }
}

function equalCell(a: Cell, b: Cell | undefined) {
  if (a instanceof Uint8Array && b instanceof Uint8Array) return Buffer.compare(a, b) === 0;

  // Generated JSON is canonicalized by the schema's PG-compatible projection functions.
  return Object.is(a, b);
}

function checkBlob(table: Table, row: Cell[]) {
  if (!["blobs", "worker_preview_uploads", "thread_replication_content"].includes(table.name)) return;
  const get = (name: string) => row[table.columns.findIndex((c) => c.name === name)];
  const data = get("data");

  if (data === null && table.name === "blobs") return; // Externally stored object.
  const size = get("size_bytes");

  if (
    !(data instanceof Uint8Array) ||
    (size !== undefined && BigInt(data.length) !== size) ||
    createHash("sha256").update(data).digest("hex") !== get("sha256")
  )
    throw new ImportError(`Content hash or size mismatch in ${table.name}`);
}

export async function transferTable(source: SQL, db: Database, table: Table, verify: boolean) {
  const name = identifier(table.name);
  const fields = table.columns.map((c) => identifier(c.name));
  const written = table.columns.flatMap((c, i) => (c.generated ? [] : [i]));
  const keyClause = table.key.map((i) => `${fields[i]} IS ?`).join(" AND ");

  const query = verify
    ? `SELECT ${fields.join(",")} FROM ${name} WHERE ${keyClause}`
    : `INSERT INTO ${name}(${written.map((i) => fields[i]).join(",")}) VALUES(${written.map(() => "?").join(",")})`;

  const statement = db.prepare(query).safeIntegers(true);
  // A retry can see our previously committed fence. Its only row belongs to this cutover
  // (checked with the source locked). Copying it would prevent the destination starting.
  const filter = table.name === "gateway_relocation_fence" ? " WHERE false" : "";
  const select = `SELECT ${table.columns.map((c) => c.expression).join(",")} FROM public.${name}${filter}`;
  let count = 0n;

  try {
    for await (const raw of copyRows(source, select, table.columns.length)) {
      const row = table.columns.map((col, i) => decode(col, raw[i]!));

      if (verify) {
        const [stored, duplicate] = statement.values(...table.key.map((i) => row[i]!));

        if (!stored || duplicate || !row.every((value, i) => equalCell(value, stored[i])))
          throw new ImportError(`Row content mismatch in ${table.name}`);
        checkBlob(table, row);
      } else {
        statement.run(...written.map((i) => row[i]!));
      }

      count++;
    }

    const [total] = db.query(`SELECT count(*) FROM ${name}`).safeIntegers(true).values();

    if (total?.[0] !== count) throw new ImportError(`Row count mismatch in ${table.name}`);
  } catch (error) {
    if (error instanceof ImportError) throw error;
    // Native errors may carry constraint values, payloads, or connection details.
    throw new ImportError(`Could not ${verify ? "verify" : "copy"} PostgreSQL table ${table.name}`);
  } finally {
    statement.finalize();
  }
}

// These are the four PG-owned serial/identity sequences. Memory revisions use a separate counter.
const sequenceTables = new Map([
  ["bot_channel_messages_id_seq", "bot_channel_messages"],
  ["bot_messages_seq_seq", "bot_messages"],
  ["connector_audit_id_seq", "connector_audit"],
  ["github_git_contexts_id_seq", "github_git_contexts"],
]);

export async function copySequences(source: SQL, db: Database) {
  const rows = await source<{ name: string; standard: boolean }[]>`SELECT sequencename AS name,
    start_value=1 AND increment_by=1 AND min_value=1 AND max_value=9223372036854775807 AND NOT cycle AS standard
    FROM pg_sequences WHERE schemaname='public'`;

  if (
    rows.length !== sequenceTables.size + 1 ||
    rows.some((r) => !r.standard || (r.name !== "agent_memory_revision" && !sequenceTables.has(r.name)))
  )
    throw new ImportError("PostgreSQL sequence definitions do not match the Canopy baseline");

  for (const { name } of rows) {
    const [state] = await source.unsafe<{ value: string; called: boolean }[]>(
      `SELECT last_value::text AS value, is_called AS called FROM public.${identifier(name)}`,
    );

    if (!state) throw new ImportError("Missing PostgreSQL sequence state");
    const lastValue = BigInt(state.value);
    const used = state.called ? lastValue : lastValue - 1n;
    restoreSqliteSequence(db, name, lastValue, state.called);
    const table = sequenceTables.get(name);

    // SQLite AUTOINCREMENT uses the larger of max(rowid) and sqlite_sequence.seq. If a
    // manually rewound PG sequence would issue a different next ID, refuse the cutover.
    const [counter] = table
      ? db
          .query(
            `SELECT seq FROM sqlite_sequence WHERE name=? AND seq>=coalesce((SELECT max(rowid) FROM ${identifier(table)}),0)`,
          )
          .safeIntegers(true)
          .values(table)
      : db.query("SELECT value FROM canopy_sqlite_counters WHERE name=?").safeIntegers(true).values(name);

    if (counter?.[0] !== used) throw new ImportError("SQLite cannot preserve the PostgreSQL sequence cursor");
  }
}

export function checkConstraints(db: Database) {
  if (db.query("PRAGMA foreign_key_check").get()) throw new ImportError("Imported SQLite foreign keys are invalid");
  const [result] = db.query("PRAGMA integrity_check").values();

  if (result?.[0] !== "ok") throw new ImportError("Imported SQLite integrity check failed");
}
