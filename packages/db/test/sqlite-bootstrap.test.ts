import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { copyFileSync, existsSync, linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { createSqliteSchema } from "../src/sqlite-schema/index.ts";
import { openAuthority, recordIntent } from "../src/sqlite-bootstrap/authority.ts";
import { publishImport, recordTarget } from "../src/sqlite-import/publication.ts";
import {
  acknowledgeServerSqliteMigration,
  bootstrapSqlite,
  publishSqliteRestore,
  serverSqliteMigrationNotice,
  sqliteInstallation,
  sqliteInstallationId,
  sqliteStatus,
} from "../src/sqlite-bootstrap/index.ts";

const directory = tempDirs();

test("concurrent first starts publish one identity and reuse it across restart", async () => {
  const sqlitePath = join(directory("canopy-sqlite-start-"), "state", "database", "gateway.sqlite");
  expect(sqliteStatus(sqlitePath)).toBe("bootstrap");
  expect(serverSqliteMigrationNotice(sqlitePath)).toBeUndefined();
  expect(existsSync(sqlitePath + ".authority")).toBe(false);
  await Promise.all([bootstrapSqlite({ sqlitePath }), bootstrapSqlite({ sqlitePath })]);
  expect(sqliteStatus(sqlitePath)).toBe("ready");
  expect(serverSqliteMigrationNotice(sqlitePath)).toBeUndefined();
  await expect(acknowledgeServerSqliteMigration(sqlitePath, sqliteInstallationId(sqlitePath)!)).rejects.toThrow(
    "No completed PostgreSQL migration",
  );
  using db = new Database(sqlitePath, { readonly: true });
  const identity = db.query("SELECT id FROM canopy_database_identity").get();
  expect(identity).toBeTruthy();
  // A published database continues to work after retiring its PostgreSQL source.
  await bootstrapSqlite({ sqlitePath, postgresUrl: "postgres://127.0.0.1:1/unreachable" });
  expect(db.query("SELECT id FROM canopy_database_identity").get()).toEqual(identity);
});

test("losing or replacing the authoritative file prevents a stale import or empty bootstrap", async () => {
  const first = join(directory("canopy-sqlite-original-"), "gateway.sqlite");
  const second = join(directory("canopy-sqlite-unrelated-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: first });
  await bootstrapSqlite({ sqlitePath: second });
  rmSync(first);
  await expect(bootstrapSqlite({ sqlitePath: first })).rejects.toThrow("authoritative SQLite database is missing");
  copyFileSync(second, first);
  await expect(bootstrapSqlite({ sqlitePath: first })).rejects.toThrow("does not match this installation");
});

test("an existing database without a receipt is preserved on first start", async () => {
  const sqlitePath = join(directory("canopy-sqlite-existing-"), "gateway.sqlite");
  {
    using db = new Database(sqlitePath, { create: true });
    db.exec("CREATE TABLE unrelated(id INTEGER PRIMARY KEY); INSERT INTO unrelated VALUES(42)");
  }

  await expect(bootstrapSqlite({ sqlitePath })).rejects.toThrow("no matching authority record");
  using db = new Database(sqlitePath, { readonly: true });
  expect(db.query("SELECT id FROM unrelated").get()).toEqual({ id: 42 });
});

test("an orphaned WAL cannot be attached to a fresh gateway database", async () => {
  const sqlitePath = join(directory("canopy-sqlite-orphan-"), "gateway.sqlite");
  writeFileSync(sqlitePath + "-wal", "old recovery data", { mode: 0o600 });
  await expect(bootstrapSqlite({ sqlitePath })).rejects.toThrow("recovery files remain");
});

test("only the same restore can resume an unpublished archive or recover its published identity", async () => {
  const root = directory("canopy-sqlite-restore-");
  const source = join(root, "image");
  const path = join(root, "restored.sqlite");
  const operation = { runId: crypto.randomUUID(), archiveSha256: "a".repeat(64) };
  await bootstrapSqlite({ sqlitePath: source });
  await expect(publishSqliteRestore(path, join(root, "absent"), operation)).rejects.toThrow("ENOENT");
  await expect(bootstrapSqlite({ sqlitePath: path })).rejects.toThrow("Resume the interrupted SQLite archive restore");
  await expect(publishSqliteRestore(path, source, { ...operation, runId: crypto.randomUUID() })).rejects.toThrow(
    "another restore",
  );
  await publishSqliteRestore(path, source, operation);
  expect(sqliteStatus(path)).toBe("ready");
  // A crash after linking the new file but before the final authority commit.
  {
    using authority = new Database(path + ".authority", { readwrite: true });
    authority.exec("UPDATE authority SET ready=0");
  }

  expect(() => sqliteStatus(path)).toThrow("Resume the interrupted SQLite archive restore");
  await publishSqliteRestore(path, source, operation);
  expect(sqliteStatus(path)).toBe("ready");
  using restored = new Database(path, { readonly: true });
  using original = new Database(source, { readonly: true });
  expect(restored.query("SELECT id FROM canopy_database_identity").get()).not.toEqual(
    original.query("SELECT id FROM canopy_database_identity").get(),
  );
});

test("status recovers hot rollback journals for the data file and its authority after a process dies", async () => {
  const sqlitePath = join(directory("canopy-bootstrap-journal-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath });
  const installation = sqliteInstallation(sqlitePath);

  for (const path of [sqlitePath + ".authority", sqlitePath]) {
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `
      import { Database } from "bun:sqlite";
      const db = new Database(process.argv[1], { readwrite: true });
      db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA cache_size=2; BEGIN IMMEDIATE; CREATE TABLE partial(data BLOB); INSERT INTO partial VALUES (zeroblob(4000000))");
      process.kill(process.pid,"SIGKILL");`,
        path,
      ],
      { stdout: "ignore", stderr: "pipe" },
    );

    await child.exited;

    if (!existsSync(path + "-journal")) throw new Error(await new Response(child.stderr).text());
    {
      using readonly = new Database(path, { readonly: true });
      expect(() => readonly.query("PRAGMA schema_version").get()).toThrow();
    }

    const data = readFileSync(path);
    const journal = readFileSync(path + "-journal");
    expect(sqliteInstallation(sqlitePath, installation?.id, true)).toEqual(installation);
    expect(readFileSync(path).equals(data)).toBe(true);
    expect(readFileSync(path + "-journal").equals(journal)).toBe(true);

    expect(sqliteStatus(sqlitePath)).toBe("ready");
    using recovered = new Database(path, { readonly: true });
    expect(recovered.query("SELECT 1 FROM sqlite_schema WHERE name='partial'").get()).toBeNull();
  }
});

test("installation preflight preserves a closed WAL database and sees committed WAL even without shared memory", async () => {
  const root = directory("canopy-bootstrap-status-wal-");
  const path = join(root, "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: path });
  const original = sqliteInstallation(path);
  {
    using db = new Database(path, { readwrite: true });
    db.exec("PRAGMA journal_mode=WAL");
  }

  expect(sqliteInstallation(path, undefined, true)).toEqual(original);
  expect(existsSync(path + "-shm")).toBe(false);
  expect(existsSync(path + "-wal")).toBe(false);
  using writer = new Database(path, { readwrite: true });
  writer.exec("PRAGMA wal_autocheckpoint=0");
  writer.query("UPDATE canopy_database_identity SET id=?").run(crypto.randomUUID());
  expect(() => sqliteInstallation(path, undefined, true)).toThrow("does not match this installation");
  const cold = join(root, "cold.sqlite");

  for (const suffix of ["", "-wal", ".authority"]) copyFileSync(path + suffix, cold + suffix);
  expect(() => sqliteInstallation(cold, undefined, true)).toThrow("does not match this installation");
  expect(existsSync(cold + "-shm")).toBe(false);
  expect(readFileSync(cold + "-wal").equals(readFileSync(path + "-wal"))).toBe(true);
});

test("resuming a fresh publication removes its second database hard link", async () => {
  const sqlitePath = join(directory("canopy-bootstrap-link-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath });

  const stage = (() => {
    using marker = new Database(sqlitePath + ".authority", { readwrite: true });
    const row = marker.query<{ id: string }, []>("UPDATE authority SET ready=0 RETURNING id").get()!;

    return sqlitePath + "." + row.id + ".initializing";
  })();

  linkSync(sqlitePath, stage);
  await bootstrapSqlite({ sqlitePath });
  expect(sqliteStatus(sqlitePath)).toBe("ready");
  expect(existsSync(stage)).toBe(false);
});

test("an interrupted import refuses another installation's published database and import receipt", async () => {
  const sqlitePath = join(directory("canopy-bootstrap-receipt-"), "gateway.sqlite");
  {
    using marker = openAuthority(sqlitePath + ".authority");
    marker.transaction(() => recordIntent(marker, "postgres")).immediate();
  }

  await publishImport(sqlitePath, "independent import", async (staging, operation) => {
    using db = new Database(staging, { readwrite: true });
    createSqliteSchema(db);
    recordTarget(db, operation);
  });
  await expect(bootstrapSqlite({ sqlitePath })).rejects.toThrow("does not match the installation intent");
});

test("a completed PostgreSQL import keeps its server acknowledgement across restart and outside archive restores", async () => {
  const root = directory("canopy-pg-migration-notice-");
  const path = join(root, "imported.sqlite");
  const id = crypto.randomUUID();
  {
    using authority = openAuthority(path + ".authority");
    authority.transaction(() => recordIntent(authority, "postgres", id)).immediate();
  }

  await publishImport(
    path,
    "postgres source",
    async (stage, operation) => {
      using db = new Database(stage, { readwrite: true });
      createSqliteSchema(db);
      recordTarget(db, operation);
    },
    id,
  );
  expect(serverSqliteMigrationNotice(path)).toBeUndefined();
  await expect(acknowledgeServerSqliteMigration(path, id)).rejects.toThrow("No completed PostgreSQL migration");
  // Recover the published image just as a restarted importer does on an installation preceding the notice feature.
  await bootstrapSqlite({ sqlitePath: path });
  const image = readFileSync(path);
  expect(serverSqliteMigrationNotice(path)).toEqual({ installationId: id });
  await expect(acknowledgeServerSqliteMigration(path, crypto.randomUUID())).rejects.toThrow("another installation");
  expect(serverSqliteMigrationNotice(path)).toEqual({ installationId: id });
  await Promise.all([acknowledgeServerSqliteMigration(path, id), acknowledgeServerSqliteMigration(path, id)]);

  const restarted = Bun.spawn([
    process.execPath,
    "-e",
    `import { serverSqliteMigrationNotice } from "@canopy/db/sqlite-bootstrap";
     process.exit(serverSqliteMigrationNotice(process.argv[1]) ? 1 : 0)`,
    path,
  ]);

  expect(await restarted.exited).toBe(0);
  expect(image.equals(readFileSync(path))).toBe(true);

  const restored = join(root, "restore.sqlite");
  await publishSqliteRestore(restored, path, { archiveSha256: "b".repeat(64) });
  expect(serverSqliteMigrationNotice(restored)).toBeUndefined();
  await expect(acknowledgeServerSqliteMigration(restored, sqliteInstallationId(restored)!)).rejects.toThrow(
    "No completed PostgreSQL migration",
  );
  // A ready PG marker from this path must not authenticate another installation's data file.
  copyFileSync(restored, path);
  expect(() => serverSqliteMigrationNotice(path)).toThrow("does not match this installation");
  await expect(acknowledgeServerSqliteMigration(path, id)).rejects.toThrow("does not match this installation");
});

for (const suffix of [".authority", ".postgres-import"]) {
  test(`orphaned ${suffix} recovery files prevent initialization`, async () => {
    const sqlitePath = join(directory("canopy-bootstrap-orphan-"), "gateway.sqlite");
    writeFileSync(sqlitePath + suffix + "-journal", "old recovery data", { mode: 0o600 });
    await expect(bootstrapSqlite({ sqlitePath })).rejects.toThrow("recovery files remain");
    expect(existsSync(sqlitePath + suffix)).toBe(false);
  });
}

test("an unknown schema version preserves the installation for a compatible gateway", async () => {
  const sqlitePath = join(directory("canopy-bootstrap-version-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath });
  {
    using db = new Database(sqlitePath, { readwrite: true });
    db.exec("PRAGMA user_version=9999");
  }

  expect(() => sqliteStatus(sqlitePath)).toThrow("Unrecognized or incomplete");
  await expect(bootstrapSqlite({ sqlitePath })).rejects.toThrow("Unrecognized or incomplete");
  using db = new Database(sqlitePath, { readonly: true });
  expect(db.query("PRAGMA user_version").values()).toEqual([[9999]]);
  expect(db.query("SELECT count(*) FROM canopy_database_identity").values()).toEqual([[1]]);
});

test("an installer binds its UUID before contacting PostgreSQL and checks pending and ready authorities", async () => {
  const installationId = crypto.randomUUID();
  const other = crypto.randomUUID();
  const root = directory("canopy-bootstrap-installation-");
  const sqlitePath = join(root, "gateway.sqlite");

  await expect(bootstrapSqlite({ sqlitePath, installationId: "invalid" })).rejects.toThrow("canonical UUIDv4");
  expect(existsSync(sqlitePath + ".authority")).toBe(false);
  await bootstrapSqlite({ sqlitePath, installationId });
  expect(sqliteInstallationId(sqlitePath, installationId)).toBe(installationId);
  await expect(bootstrapSqlite({ sqlitePath, installationId: other })).rejects.toThrow("another installation");

  const pending = join(root, "pending.sqlite");
  {
    using marker = openAuthority(pending + ".authority");
    marker.transaction(() => recordIntent(marker, "postgres", installationId)).immediate();
  }

  expect(() => sqliteInstallationId(pending, other)).toThrow("another installation");
  await expect(
    bootstrapSqlite({ sqlitePath: pending, installationId: other, postgresUrl: "unreachable" }),
  ).rejects.toThrow("another installation");
  expect(existsSync(pending + ".postgres-import")).toBe(false);
});
