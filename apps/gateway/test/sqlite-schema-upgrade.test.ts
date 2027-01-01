import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import {
  bootstrapSqlite,
  registerSqliteSchemaFunctions,
  sqliteInstallationId,
  sqliteStatus,
} from "@canopy/db/sqlite-bootstrap";
import {
  createSqliteSchemaV1,
  createSqliteSchemaV2,
  createSqliteSchemaV3,
  createSqliteSchemaV4,
} from "../../../packages/db/src/sqlite-schema/index.ts";
import { acquireSqliteLifecycle } from "@canopy/db/sqlite-lifecycle";
import { exportBundle, importBundle } from "../src/migration/bundle.ts";
import { inspectDatabaseCapacity, preflightDatabase, readRestoreReceipt } from "../src/migration/migration-database.ts";
import { readFence } from "../src/migration/relocation-fence.ts";
import { migrateSqliteCli, preparePublishedGatewaySqlite } from "../src/sqlite-migrate.ts";

const directory = tempDirs();

async function priorInstallation(path: string, createSchema = createSqliteSchemaV1) {
  const installationId = randomUUID();
  await bootstrapSqlite({ sqlitePath: path, installationId });
  const old = path + ".old";
  {
    using db = new Database(old, { create: true });
    createSchema(db);
    db.exec(
      "CREATE TABLE canopy_database_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL) STRICT",
    );
    db.query("INSERT INTO canopy_database_identity VALUES(1,?)").run(installationId);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Original user','admin')").run(
      randomUUID(),
    );
  }

  copyFileSync(old, path);

  return installationId;
}

test("Compose status identifies v1 while its gateway serves, then the replacement upgrades with automatic migration disabled", async () => {
  const path = join(directory("canopy-v1-status-"), "gateway.sqlite");
  const id = await priorInstallation(path);

  const env = {
    CANOPY_SQLITE_PATH: path,
    CANOPY_SQLITE_EXPECTED_ID: id,
    CANOPY_MIGRATE: "0",
    CANOPY_DATABASE_URL: "unreachable",
  };

  expect(sqliteStatus(path)).toBe("upgrade");
  {
    using _lease = acquireSqliteLifecycle(path);
    const original = readFileSync(path);
    const authority = readFileSync(path + ".authority");

    const status = Bun.spawn([process.execPath, "apps/gateway/src/main.ts", "migrate", "--sqlite-status"], {
      env: { ...process.env, ...env },
      cwd: join(import.meta.dir, "../../.."),
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(await status.exited).toBe(0);
    expect(await new Response(status.stdout).text()).toBe(id + "\n");
    expect(await migrateSqliteCli(["--sqlite-status"], { ...env, CANOPY_SQLITE_EXPECTED_ID: randomUUID() })).toBe(1);
    await expect(preparePublishedGatewaySqlite(env, path)).rejects.toThrow("Stop the serving gateway");
    expect(readFileSync(path).equals(original)).toBe(true);
    expect(readFileSync(path + ".authority").equals(authority)).toBe(true);
    expect(sqliteStatus(path)).toBe("upgrade");
  }

  await expect(
    preparePublishedGatewaySqlite({ ...env, CANOPY_SQLITE_EXPECTED_ID: randomUUID() }, path),
  ).rejects.toThrow("another installation");
  expect(sqliteStatus(path)).toBe("upgrade");
  expect(await Promise.all([preparePublishedGatewaySqlite(env, path), migrateSqliteCli([], env)])).toEqual([id, 0]);
  expect(sqliteStatus(path, id)).toBe("ready");
  using db = new Database(path, { readonly: true });
  expect(db.query("SELECT display_name FROM users").values()).toEqual([["Original user"]]);
});

test.each([
  { version: 1, migration: 243, createSchema: createSqliteSchemaV1 },
  { version: 2, migration: 246, createSchema: createSqliteSchemaV2 },
  { version: 3, migration: 246, createSchema: createSqliteSchemaV3 },
  { version: 4, migration: 246, createSchema: createSqliteSchemaV4 },
])(
  "signed v$version backup preserves its original metadata and restores into a verified current installation",
  async ({ version, migration, createSchema }) => {
    const root = directory("canopy-v1-bundle-");

    const path = join(root, "gateway.sqlite"),
      target = join(root, "restored.sqlite"),
      bundle = join(root, "private-bundle");

    const secret = randomBytes(32);
    const env = { CANOPY_SQLITE_PATH: path, CANOPY_SECRETS_KEY: secret.toString("base64") };
    const sourceId = await priorInstallation(path, createSchema);
    const destination = { ...env, CANOPY_SQLITE_PATH: target };
    await preflightDatabase(destination, await inspectDatabaseCapacity(env));
    const manifest = await exportBundle(env, bundle);
    expect(manifest.database).toMatchObject({ sqliteSchemaVersion: version, schemaMigration: migration });
    const saved = join(bundle, "manifest.json");
    // This signer emulates the preceding release: inspection of the authenticated bytes still validates the historical DDL.
    const legacy = JSON.stringify({ ...manifest, version: "0.1.0" });
    writeFileSync(
      saved,
      JSON.stringify({
        manifest: legacy,
        signature: createHmac("sha256", secret)
          .update("canopy.gateway-migration.manifest.v1\0")
          .update(legacy)
          .digest("hex"),
      }),
    );
    const archive = join(bundle, "database.dump");
    const before = readFileSync(archive);
    await importBundle(destination, bundle);
    expect(sqliteStatus(path, sourceId)).toBe("upgrade");
    expect(sqliteStatus(target)).toBe("ready");
    expect(readFileSync(archive).equals(before)).toBe(true);
    using db = new Database(target, { readonly: true });
    expect(db.query("SELECT display_name FROM users").values()).toEqual([["Original user"]]);
    expect(db.query("SELECT id FROM canopy_database_identity").values()).not.toEqual([[sourceId]]);
  },
);

test("retry confirms and upgrades a drained v1 destination already published by the preceding release", async () => {
  const root = directory("canopy-v1-restore-retry-");
  const path = join(root, "source.sqlite");
  const target = join(root, "restored.sqlite");
  const bundle = join(root, "bundle");
  const runId = randomUUID();
  const env = { CANOPY_SQLITE_PATH: path, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") };
  const destination = { ...env, CANOPY_SQLITE_PATH: target };
  await priorInstallation(path);
  {
    using source = new Database(path, { readwrite: true });
    registerSqliteSchemaFunctions(source);
    source.query("INSERT INTO gateway_relocation_fence(operation_id,state) VALUES(?,'drained')").run(runId);
  }

  const manifest = await exportBundle(env, bundle, true);
  await importBundle(destination, bundle, { runId });
  const targetId = sqliteInstallationId(target);
  // Reconstruct the v1 publication boundary: the previous release stamped its target identity
  // and archive receipt in the same data image before the authority committed ready.
  copyFileSync(join(bundle, "database.dump"), target);
  {
    using old = new Database(target, { readwrite: true });
    registerSqliteSchemaFunctions(old);
    old.query("UPDATE canopy_database_identity SET id=?").run(targetId!);
    old
      .query("INSERT INTO gateway_relocation_receipts(run_id,archive_sha256) VALUES(?,?)")
      .run(runId, manifest.archiveSha256);
  }

  const expectedReceipt = { runId, archiveSha256: manifest.archiveSha256 };
  expect(sqliteStatus(target)).toBe("upgrade");
  expect(await readRestoreReceipt(destination, runId)).toEqual(expectedReceipt);
  expect(await readFence(destination)).toEqual({ operationId: runId, state: "drained" });
  await importBundle(destination, bundle, { runId });
  expect(sqliteStatus(target, targetId)).toBe("ready");
  expect(await readRestoreReceipt(destination, runId)).toEqual(expectedReceipt);
  expect(await readFence(destination)).toEqual({ operationId: runId, state: "drained" });
});

test("leftover PostgreSQL settings block a gateway without SQLite data and are ignored once that data exists", async () => {
  const root = directory("canopy-legacy-postgres-");
  const path = join(root, "database", "gateway.sqlite");

  const gateway = (args: readonly string[], overrides: Record<string, string> = {}) =>
    Bun.spawn([process.execPath, "apps/gateway/src/main.ts", ...args], {
      env: {
        PATH: process.env["PATH"],
        HOME: root,
        CANOPY_LOG_DIR: join(root, "logs"),
        CANOPY_SQLITE_PATH: path,
        CANOPY_DATABASE_URL: " postgres://operator:fixture-password@127.0.0.1:1/canopy ",
        CANOPY_SECRETS_KEY: randomBytes(32).toString("base64"),
        CANOPY_UI_SERVICE_TOKEN: randomBytes(32).toString("hex"),
        CANOPY_PORT: "0",
        ...overrides,
      },
      cwd: join(import.meta.dir, "../../.."),
      stdout: "pipe",
      stderr: "pipe",
    });

  for (const { args, overrides, code } of [
    { args: [], overrides: {}, code: 1 },
    { args: [], overrides: { CANOPY_MIGRATE: "0" }, code: 1 },
    { args: ["migrate"], overrides: {}, code: 78 },
  ]) {
    const blocked = gateway(args, overrides);
    const errors = await new Response(blocked.stderr).text();
    expect(await blocked.exited).toBe(code);
    expect(errors).toContain("This Canopy release cannot import PostgreSQL");
    expect(errors).not.toContain("fixture-password");
    expect(existsSync(path)).toBe(false);
    expect(existsSync(path + ".authority")).toBe(false);
  }

  // Launchers read 3 as "supports SQLite, no database yet"; any other failure would block their update.
  expect(await gateway(["migrate", "--sqlite-status"]).exited).toBe(3);

  await bootstrapSqlite({ sqlitePath: path });
  // An import interrupted in an older release leaves an intent record and must not become an empty database.
  const interrupted = join(root, "interrupted", "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: interrupted });
  {
    using authority = new Database(interrupted + ".authority", { readwrite: true });
    authority.exec("UPDATE authority SET source='postgres',ready=0");
  }

  rmSync(interrupted);
  const unfinished = gateway(["migrate"], { CANOPY_SQLITE_PATH: interrupted });
  expect(await new Response(unfinished.stderr).text()).toContain("The PostgreSQL migration is incomplete");
  expect(await unfinished.exited).toBe(78);
  expect(existsSync(interrupted)).toBe(false);

  const serving = gateway([]);
  let output = "";

  try {
    const decoder = new TextDecoder();

    for await (const chunk of serving.stdout) {
      output += decoder.decode(chunk, { stream: true });

      if (output.includes("listening on")) break;
    }

    expect(output).toContain("listening on");
  } finally {
    serving.kill();
    await serving.exited;
  }
}, 60_000);
