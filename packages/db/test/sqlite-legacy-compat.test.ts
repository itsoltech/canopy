import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { openAuthority, recordIntent } from "../src/sqlite-bootstrap/authority.ts";
import {
  acknowledgeServerSqliteMigration,
  assertSqliteSchema,
  bootstrapSqlite,
  serverSqliteMigrationNotice,
  SQLITE_SCHEMA_VERSION,
  sqliteInstallation,
  sqliteInstallationId,
  sqliteStatus,
} from "../src/sqlite-bootstrap/index.ts";
import { sqliteLayer } from "../src/sqlite-client/index.ts";
import { legacyReceipt, legacyV3Snapshot } from "./support/legacy-sqlite.ts";
import { createSqliteSchema } from "../src/sqlite-schema/index.ts";

const directory = tempDirs();

const SAMPLE_JSON = '{"effort":{"a":1.2300,"x":null},"model":"M","ignored":true,"serviceTier":9.007199254740993e15}';

const EXPECTED_PG_JSONB_TEXT =
  '{"model": "M", "effort": {"a": 1.2300, "x": null}, "ignored": true, "serviceTier": 9007199254740993}';

const EXPECTED_PG_JSONB_HASH = createHash("sha256").update(EXPECTED_PG_JSONB_TEXT).digest("hex");

function writeReadyPostgresAuthority(sqlitePath: string, installationId: string) {
  using authority = openAuthority(sqlitePath + ".authority");
  authority
    .transaction(() => {
      recordIntent(authority, "postgres", installationId);
      authority.query("UPDATE authority SET ready=1 WHERE singleton=1 AND id=?").run(installationId);
    })
    .immediate();
}

function installLegacyIdentity(db: Database, installationId: string) {
  db.exec(
    "CREATE TABLE canopy_database_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL) STRICT",
  );
  db.query("INSERT INTO canopy_database_identity VALUES(1,?)").run(installationId);
}

test("legacy configuration blocks fresh initialization but leaves an existing installation usable", async () => {
  const sqlitePath = join(directory("canopy-sqlite-legacy-config-"), "gateway.sqlite");
  const options = { sqlitePath, legacyPostgresConfigured: true };
  await expect(bootstrapSqlite(options)).rejects.toThrow("unmigrated PostgreSQL configuration");
  expect(existsSync(sqlitePath)).toBe(false);
  expect(existsSync(sqlitePath + ".authority")).toBe(false);

  await bootstrapSqlite({ sqlitePath });
  const installationId = sqliteInstallationId(sqlitePath);
  await bootstrapSqlite(options);
  expect(sqliteInstallationId(sqlitePath)).toBe(installationId);
});

test("incomplete legacy imports block startup even after removing the old configuration", async () => {
  const sqlitePath = join(directory("canopy-sqlite-incomplete-"), "gateway.sqlite");
  const installationId = randomUUID();
  {
    using authority = openAuthority(sqlitePath + ".authority");
    authority.transaction(() => recordIntent(authority, "postgres", installationId)).immediate();
  }

  await expect(bootstrapSqlite({ sqlitePath })).rejects.toThrow("last migration-capable Canopy release");
  expect(existsSync(sqlitePath)).toBe(false);

  // The old release could crash after publication and before marking the record ready.
  {
    using db = new Database(sqlitePath, { create: true });
    createSqliteSchema(db);
    legacyReceipt(db, installationId);
    installLegacyIdentity(db, installationId);
  }

  await expect(bootstrapSqlite({ sqlitePath })).rejects.toThrow("last migration-capable Canopy release");
  expect(() => sqliteStatus(sqlitePath)).toThrow("migration is incomplete");
});

test("an already-migrated v3 SQLite database with postgres authority and import marker upgrades and restarts without PostgreSQL", async () => {
  const sqlitePath = join(directory("canopy-sqlite-legacy-v3-"), "gateway.sqlite");
  const installationId = randomUUID();
  const owner = randomUUID();
  const worker = randomUUID();

  {
    using db = new Database(sqlitePath, { create: true, readwrite: true });
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON");
    const finishSnapshot = legacyV3Snapshot(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?,'Owner','admin')").run(
      owner,
      owner + "@example.test",
    );
    db.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES(?,?,'Legacy worker','hash')").run(
      worker,
      owner,
    );
    db.query("INSERT INTO worker_configs(worker_id,version,config,updated_by) VALUES(?,2,?,?)").run(
      worker,
      SAMPLE_JSON,
      owner,
    );
    finishSnapshot();
    legacyReceipt(db, installationId);
    installLegacyIdentity(db, installationId);
  }

  writeReadyPostgresAuthority(sqlitePath, installationId);

  expect(sqliteStatus(sqlitePath, installationId)).toBe("upgrade");
  expect(sqliteInstallation(sqlitePath, installationId)).toEqual({ id: installationId, version: 3 });
  expect(serverSqliteMigrationNotice(sqlitePath)).toEqual({ installationId });

  await bootstrapSqlite({ sqlitePath, installationId, legacyPostgresConfigured: true });

  expect(sqliteStatus(sqlitePath, installationId)).toBe("ready");
  expect(sqliteInstallationId(sqlitePath, installationId)).toBe(installationId);
  expect(serverSqliteMigrationNotice(sqlitePath)).toEqual({ installationId });

  const first = ManagedRuntime.make(sqliteLayer(sqlitePath, { existing: true }));

  try {
    const [marker] = await first.runPromise(
      SqlClient.SqlClient.use((sql) => sql<{ operation: string }>`SELECT operation FROM canopy_postgres_import`),
    );

    expect(marker).toEqual({ operation: installationId });

    const [hashes] = await first.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{ canonical: string; hash: string; version: number }>`
            SELECT canopy_pg_jsonb_text(config) AS canonical,
                   config_content_hash(config) AS hash,
                   version
            FROM worker_configs WHERE worker_id = ${worker}`,
      ),
    );

    expect(hashes).toEqual({
      canonical: EXPECTED_PG_JSONB_TEXT,
      hash: EXPECTED_PG_JSONB_HASH,
      version: 2,
    });

    const nextConfig = SAMPLE_JSON.replace("9.007199254740993e15", "9.007199254740992e15");
    await first.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE worker_configs SET version = 3, config = ${nextConfig} WHERE worker_id = ${worker}`,
      ),
    );
  } finally {
    await first.dispose();
  }

  await acknowledgeServerSqliteMigration(sqlitePath, installationId);
  expect(serverSqliteMigrationNotice(sqlitePath)).toBeUndefined();

  // Reopen and restart with zero PostgreSQL (even if a retired URL is still configured).
  await bootstrapSqlite({ sqlitePath, installationId });
  await bootstrapSqlite({
    sqlitePath,
    installationId,
    legacyPostgresConfigured: true,
  });

  expect(sqliteStatus(sqlitePath, installationId)).toBe("ready");
  expect(serverSqliteMigrationNotice(sqlitePath)).toBeUndefined();

  {
    using raw = new Database(sqlitePath, { readonly: true });
    assertSqliteSchema(raw);
  }

  const restarted = ManagedRuntime.make(sqliteLayer(sqlitePath, { existing: true }));

  try {
    const [row] = await restarted.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{ version: number; history_count: number; operation: string }>`
            SELECT wc.version,
                   (SELECT count(*) FROM worker_config_history WHERE worker_id = wc.worker_id) AS history_count,
                   (SELECT operation FROM canopy_postgres_import) AS operation
            FROM worker_configs wc WHERE wc.worker_id = ${worker}`,
      ),
    );

    expect(row).toEqual({ version: 3, history_count: 1, operation: installationId });
  } finally {
    await restarted.dispose();
  }
});

test("an already-migrated current-version SQLite database opens and restarts cleanly without PostgreSQL", async () => {
  const sqlitePath = join(directory("canopy-sqlite-legacy-current-"), "gateway.sqlite");
  const installationId = randomUUID();

  {
    using db = new Database(sqlitePath, { create: true, readwrite: true });
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON");
    createSqliteSchema(db);
    legacyReceipt(db, installationId);
    installLegacyIdentity(db, installationId);
    assertSqliteSchema(db);
  }

  writeReadyPostgresAuthority(sqlitePath, installationId);

  expect(sqliteStatus(sqlitePath, installationId)).toBe("ready");
  expect(sqliteInstallation(sqlitePath, installationId)).toEqual({
    id: installationId,
    version: SQLITE_SCHEMA_VERSION,
  });

  await bootstrapSqlite({ sqlitePath, installationId });
  expect(sqliteStatus(sqlitePath, installationId)).toBe("ready");

  const session = ManagedRuntime.make(sqliteLayer(sqlitePath, { existing: true }));

  try {
    const [check] = await session.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{ id: string; operation: string }>`
            SELECT i.id, p.operation FROM canopy_database_identity i CROSS JOIN canopy_postgres_import p`,
      ),
    );

    expect(check).toEqual({ id: installationId, operation: installationId });
  } finally {
    await session.dispose();
  }

  await bootstrapSqlite({ sqlitePath, installationId });
  expect(sqliteInstallationId(sqlitePath, installationId)).toBe(installationId);
});

test("canopy_pg_jsonb_text and config_content_hash preserve canonical PostgreSQL JSONB hashes", () => {
  using db = new Database(":memory:");
  createSqliteSchema(db);

  const reordered =
    '{ "serviceTier" : 9007199254740993 , "ignored" : true , "model" : "M" , "effort" : { "x" : null , "a" : 1.2300 } }';

  const adjacentBigint = SAMPLE_JSON.replace("9.007199254740993e15", "9007199254740992");

  const read = db.query<{ canonical: string; hash: string }, [string]>(
    "SELECT canopy_pg_jsonb_text(?1) AS canonical, config_content_hash(?1) AS hash",
  );

  expect(read.get(SAMPLE_JSON)).toEqual({
    canonical: EXPECTED_PG_JSONB_TEXT,
    hash: EXPECTED_PG_JSONB_HASH,
  });
  expect(read.get(reordered)).toEqual({
    canonical: EXPECTED_PG_JSONB_TEXT,
    hash: EXPECTED_PG_JSONB_HASH,
  });
  expect(read.get(adjacentBigint)?.hash).not.toBe(EXPECTED_PG_JSONB_HASH);
});
