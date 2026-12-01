import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { prepareMarkerFile } from "./files.ts";

export interface Authority {
  id: string;
  source: "fresh" | "postgres" | "restore";
  ready: 0 | 1;
}

// Distinct from the gateway data file. This record survives losing the data file.
const AUTHORITY_APPLICATION_ID = 0x434e4155;

const authorityId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function verifyInstallationId(expected?: string, current?: Authority) {
  if (expected === undefined) return;

  if (!authorityId.test(expected)) throw new Error("The requested installation ID must be a canonical UUIDv4.");

  if (current && expected !== current.id) throw new Error("The database authority belongs to another installation.");
}

export function readAuthority(db: Database) {
  const header = db
    .query<{ application_id: number; user_version: number }, []>(
      "SELECT application_id,user_version FROM pragma_application_id,pragma_user_version",
    )
    .get();

  if (header?.application_id !== AUTHORITY_APPLICATION_ID) {
    if (
      header?.application_id !== 0 ||
      header.user_version !== 0 ||
      db.query("SELECT 1 FROM sqlite_schema LIMIT 1").get()
    )
      throw new Error("The gateway database authority file has an unknown format.");

    return undefined;
  }

  if (header.user_version !== 0) throw new Error("The gateway database authority file has an unknown version.");
  const record = db.query<Authority, []>("SELECT id,source,ready FROM authority WHERE singleton=1").get();

  if (!record) throw new Error("The gateway database authority record is missing.");

  // The intent ID names private staging files during crash recovery.
  if (
    !authorityId.test(record.id) ||
    !["fresh", "postgres", "restore"].includes(record.source) ||
    (record.ready !== 0 && record.ready !== 1)
  )
    throw new Error("The gateway database authority record is invalid.");

  return record;
}

async function begin(db: Database) {
  for (;;) {
    try {
      db.exec("BEGIN IMMEDIATE");

      return;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "SQLITE_BUSY")) throw error;
      await delay(250);
    }
  }
}

export async function locked<A>(db: Database, work: () => A | Promise<A>): Promise<A> {
  await begin(db);

  try {
    const value = await work();
    db.exec("COMMIT");

    return value;
  } finally {
    if (db.inTransaction) db.exec("ROLLBACK");
  }
}

export function openAuthority(path: string, { existing = false } = {}) {
  if (!existing) prepareMarkerFile(path);
  const db = new Database(path, { readwrite: true });

  try {
    db.exec("PRAGMA busy_timeout=0; PRAGMA synchronous=FULL");

    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function recordIntent(db: Database, source: Authority["source"], installationId?: string) {
  const existing = readAuthority(db);

  verifyInstallationId(installationId, existing);

  if (existing) return existing;
  db.exec(`PRAGMA application_id=${AUTHORITY_APPLICATION_ID};
    CREATE TABLE authority (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      id TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('postgres','fresh','restore')),
      ready INTEGER NOT NULL CHECK(ready IN (0,1))
    ) STRICT`);
  const id = installationId ?? randomUUID();
  db.query("INSERT INTO authority VALUES(1,?,?,0)").run(id, source);

  return { id, source, ready: 0 } satisfies Authority;
}
