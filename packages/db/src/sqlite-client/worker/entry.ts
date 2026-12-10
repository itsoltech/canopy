import { Database, SQLiteError, type SQLQueryBindings } from "bun:sqlite";
import { ptr } from "bun:ffi";
import { Cause, Effect, Exit } from "effect";
import type { SqlConnection } from "effect/sql";
import { registerSqliteSchemaFunctions } from "../../sqlite-schema/functions.ts";
import { retryBusy, sqliteCall } from "../execute.ts";
import { sqlitePlaceholders } from "../placeholders.ts";
import type { Command, Query, Reply } from "./protocol.ts";

declare const self: Worker;

let db: Database | undefined;
let flag: Int32Array<SharedArrayBuffer> | undefined;
let snapshot = false;

function close() {
  db?.close(true);
  db = undefined;
  flag = undefined;
}

function read(reader: Database, query: Query): Reply {
  if (snapshot && !reader.inTransaction) throw new Error("SQLite read snapshot has ended");
  const sql = sqlitePlaceholders(query.sql);

  const statement = query.cached
    ? reader.query<SqlConnection.Row, SQLQueryBindings[]>(sql)
    : reader.prepare<SqlConnection.Row, SQLQueryBindings[]>(sql);

  try {
    if (!statement.readonly) throw new Error("Expected a read-only SQLite statement");

    if (statement.paramsCount !== query.params.length) throw new RangeError("SQLite parameter count mismatch");
    statement.safeIntegers(query.safe);

    return query.values
      ? { kind: "values", values: statement.values(...query.params) ?? [] }
      : { kind: "rows", rows: statement.all(...query.params) };
  } finally {
    if (!query.cached) statement.finalize();
  }
}

function execute(command: Command): Reply {
  if (command.kind === "close") {
    close();

    return { kind: "ok" };
  }

  if (command.kind === "open") {
    close();
    flag = command.flag;
    // Bun selects the SQLite implementation once per process, before the writer opens.
    db = new Database(command.path, { readonly: true, strict: true });
    db.run("PRAGMA busy_timeout = 0");
    db.run("PRAGMA query_only = ON");
    // Only the fixed extension initializer runs while this direct-only getter is active.
    const options = { directOnly: true, safeIntegers: true };
    const address = BigInt(ptr(command.flag));
    db.function("canopy_initial_read_flag", options, () => address);

    try {
      db.loadExtension(command.library, "sqlite3_canopy_init");
    } finally {
      db.function("canopy_initial_read_flag", options, () => null);
    }

    registerSqliteSchemaFunctions(db);

    return { kind: "ready", sourceId: db.query<{ id: string }, []>("SELECT sqlite_source_id() AS id").get()!.id };
  }

  if (!db || !flag) throw new Error("SQLite read worker is closed");

  if (command.kind === "release") {
    if (db.inTransaction) db.run("ROLLBACK");
    snapshot = false;
  } else if (command.kind === "begin") {
    db.run("BEGIN");
    snapshot = true;
  } else if (command.kind === "query") {
    if (Atomics.load(flag, 0)) throw new Error("SQLite read interrupted");

    return read(db, command);
  }

  return { kind: "ok" };
}

self.onmessage = async ({ data }: MessageEvent<Command>) => {
  const exit = await Effect.runPromiseExit(retryBusy(sqliteCall("execute", () => execute(data))));

  if (Exit.isSuccess(exit)) self.postMessage(exit.value);
  else {
    const reason = exit.cause.reasons[0];
    const error = reason && Cause.isFailReason(reason) ? reason.error.reason.cause : undefined;

    if (data.kind === "open") close();
    self.postMessage({
      kind: "error",
      message: error instanceof Error ? error.message : "SQLite read worker failed",
      ...(error instanceof SQLiteError && { code: error.code }),
    } satisfies Reply);
  }
};
