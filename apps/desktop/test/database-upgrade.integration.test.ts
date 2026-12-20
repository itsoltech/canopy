import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { SQL } from "bun";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDirs } from "@canopy/testing";
import { runtimePaths } from "../src/runtime/launch.ts";
import { serviceEnvironment } from "../src/runtime/config.ts";
import { Logs } from "../src/runtime/log.ts";
import { prepareLocalDatabase, type LocalDatabaseOptions } from "../src/runtime/local-database.ts";
import { MigrationJournalFile } from "../src/runtime/migration-state.ts";
import { retireImportedPostgres } from "../src/runtime/postgres-retirement.ts";
import { Supervisor } from "../src/runtime/process.ts";
import { decryptSecret, encryptSecret, SECRETS_KEY_ID } from "@canopy/db/secrets";
import { postgresArchive, postgresRegistry } from "./postgres-fixture.ts";

const temp = tempDirs();

function setup(directory: string) {
  const bundle = join(directory, "bundle");
  mkdirSync(bundle);
  const paths = { ...runtimePaths(bundle), bun: process.execPath };
  const entry = new URL("../../gateway/src/desktop-sidecar.ts", import.meta.url);
  // Source sidecar with the same compile-time capability as the migration-enabled package.
  writeFileSync(
    paths.gateway,
    `const child = Bun.spawn([process.execPath, "--define", "CANOPY_SQLITE_RUNTIME_READY=true", ${JSON.stringify(fileURLToPath(entry))}, ...process.argv.slice(2)], {stdio:["inherit","inherit","inherit"]}); process.exit(await child.exited);\n`,
  );
  const manifest = join(bundle, "target.json");
  const logs = new Logs(join(directory, "logs"));

  const options: LocalDatabaseOptions = {
    directory,
    paths,
    secrets: {
      databasePassword: randomBytes(32).toString("hex"),
      runtimeDatabasePassword: randomBytes(32).toString("hex"),
      secretsKey: randomBytes(32).toString("base64"),
      serviceToken: randomBytes(32).toString("hex"),
    },
    env: serviceEnvironment(),
    signal: new AbortController().signal,
    supervisor: new Supervisor(logs),
    testing: undefined,
    progress: () => {},
    log: (line) => logs.write("desktop", line),
  };

  logs.protect(...Object.values(options.secrets));

  return { options, manifest, logs };
}

test("a fresh SQLite desktop and its restart need no PostgreSQL runtime", async () => {
  const directory = temp("canopy-desktop-sqlite-fresh-");
  const { options, manifest } = setup(directory);
  writeFileSync(manifest, JSON.stringify({ databaseBootstrap: "sqlite-v1" }));

  try {
    await prepareLocalDatabase(options);
    const path = join(directory, "gateway.sqlite");

    {
      using sql = new Database(path, { readonly: true });
      expect(sql.query("SELECT name FROM sqlite_schema WHERE type='table' AND name='users'").get()).toEqual({
        name: "users",
      });
    }

    await prepareLocalDatabase(options);
    expect(existsSync(join(directory, "postgres"))).toBe(false);
    expect(options.supervisor.pids).toEqual([]);
  } finally {
    await options.supervisor.stop();
  }
}, 30_000);

test("upgrading a desktop imports the original rows after interrupted startup and retires its cluster after 14 days", async () => {
  const directory = temp("canopy-desktop-sqlite-upgrade-");
  const { manifest, logs, options } = setup(directory);
  const fixture = postgresArchive(join(directory, "registry"));
  const registry = await postgresRegistry(fixture.bytes);
  options.testing = registry;
  options.paths.postgres = fixture.manifest;
  writeFileSync(manifest, JSON.stringify({ databaseBootstrap: "postgres" }));
  const ownerId = randomUUID();
  const secretId = randomUUID();
  const secretsKey = Buffer.from(options.secrets.secretsKey, "base64");
  const value = randomBytes(40).toString("base64");
  const ciphertext = encryptSecret(secretsKey, value);

  try {
    const previous = await prepareLocalDatabase(options);

    if (previous.engine !== "postgres") throw new Error("The fixture needs a PostgreSQL source");
    const sql = new SQL(previous.adminUrl, { max: 1 });

    try {
      await sql`INSERT INTO users (id, email, display_name, role)
        VALUES (${ownerId}, 'desktop@localhost', 'Original owner', 'admin')`;
      await sql`INSERT INTO secrets (id, owner_user_id, name, ciphertext, key_id, created_by)
        VALUES (${secretId}, ${ownerId}, 'upgrade', ${ciphertext}, ${SECRETS_KEY_ID}, ${ownerId})`;
    } finally {
      await sql.close();
    }

    await options.supervisor.stop();
    options.supervisor = new Supervisor(logs);
    registry.offline(true);
    writeFileSync(manifest, JSON.stringify({ databaseBootstrap: "sqlite-v1" }));
    const relocation = new MigrationJournalFile(directory);
    relocation.save({ version: 1, runId: randomUUID(), kind: "move", phase: "prepared", target: "fixture.invalid" });
    expect((await prepareLocalDatabase(options)).engine).toBe("postgres");
    expect(existsSync(join(directory, "gateway.sqlite.authority"))).toBe(false);
    await options.supervisor.stop();
    options.supervisor = new Supervisor(logs);
    relocation.clear();
    const abort = new AbortController();
    await expect(
      prepareLocalDatabase({
        ...options,
        signal: abort.signal,
        progress: (value) => {
          if (value?.phase === "installing") abort.abort(new Error("Fixture interrupted the upgrade"));
        },
      }),
    ).rejects.toThrow("Fixture interrupted the upgrade");
    const data = join(directory, "postgres", "data");
    expect(readFileSync(join(data, "PG_VERSION"), "utf8").trim()).toBe("18");
    expect(existsSync(join(data, "postmaster.pid"))).toBe(false);
    expect(options.supervisor.pids).toEqual([]);

    // A replacement controller can start while the one that lost its Electron pipe is still importing.
    const replacement = new Supervisor(logs);

    const starts = await Promise.allSettled([
      prepareLocalDatabase(options),
      prepareLocalDatabase({ ...options, supervisor: replacement }),
    ]);

    await replacement.stop();

    for (const result of starts) if (result.status === "rejected") throw result.reason;
    const path = join(directory, "gateway.sqlite");

    {
      using sqlite = new Database(path, { readonly: true });

      const row = sqlite
        .query<{ ciphertext: Uint8Array }, [string]>("SELECT ciphertext FROM secrets WHERE id=?")
        .get(secretId);

      expect(row && decryptSecret(secretsKey, row.ciphertext) === value).toBe(true);
    }

    expect(existsSync(join(data, "PG_VERSION"))).toBe(true);
    expect(existsSync(join(data, "postmaster.pid"))).toBe(false);
    // Taking away the cached runtime also proves that the verified target never attempts a repeat import.
    renameSync(options.paths.postgres, options.paths.postgres + ".kept");
    await prepareLocalDatabase(options);
    renameSync(path, path + ".kept");
    await expect(prepareLocalDatabase(options)).rejects.toThrow("SQLite database");
    expect(existsSync(path)).toBe(false);
    expect(options.supervisor.pids).toEqual([]);

    // The fenced cluster stays for 14 days after publication and while a relocation may still export it.
    renameSync(path + ".kept", path);
    const due = statSync(path + ".postgres-import").mtimeMs + 14 * 24 * 60 * 60 * 1000;

    const retirement: string[] = [];

    const retire = (now: number) =>
      retireImportedPostgres(directory, { signal: options.signal, log: (line) => retirement.push(line), now });

    await retire(due - 60_000);
    expect(retirement.at(-1)).toContain("recovery period ends in 1 day");
    expect(existsSync(join(data, "PG_VERSION"))).toBe(true);
    relocation.save({ version: 1, runId: randomUUID(), kind: "move", phase: "prepared", target: "fixture.invalid" });
    await retire(due);
    expect(retirement.at(-1)).toContain("relocation");
    expect(existsSync(join(data, "PG_VERSION"))).toBe(true);
    relocation.clear();
    const backup = join(directory, "postgres", "manual-backup");
    writeFileSync(backup, "keep");
    await retire(due);
    expect(retirement.at(-1)).toContain("Unexpected files");
    expect(readFileSync(backup, "utf8")).toBe("keep");
    expect(existsSync(join(data, "PG_VERSION"))).toBe(true);
    renameSync(backup, join(directory, "manual-backup"));
    // An interrupted earlier removal is finished; a user's similarly named copy is not ours to delete.
    mkdirSync(join(directory, `postgres.retired-${randomUUID()}`, "data"), { recursive: true });
    mkdirSync(join(directory, "postgres.retired-backup"));
    await retire(due);
    expect(readdirSync(directory).filter((entry) => entry.startsWith("postgres"))).toEqual(["postgres.retired-backup"]);
    expect((await prepareLocalDatabase(options)).engine).toBe("sqlite");
    // Without the cluster, a missing database must still stop startup instead of creating an empty one.
    renameSync(path, path + ".kept");
    await expect(prepareLocalDatabase(options)).rejects.toThrow("SQLite database");
    expect(existsSync(path)).toBe(false);
  } finally {
    await options.supervisor.stop();
    await registry.close();
  }
}, 120_000);
