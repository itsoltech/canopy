import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDirs } from "@canopy/testing";
import { runtimePaths } from "../src/runtime/launch.ts";
import { serviceEnvironment } from "../src/runtime/config.ts";
import { Logs } from "../src/runtime/log.ts";
import { prepareLocalDatabase, type LocalDatabaseOptions } from "../src/runtime/local-database.ts";
import { Supervisor } from "../src/runtime/process.ts";
import { DesktopRuntime } from "../src/runtime/runtime.ts";

const temp = tempDirs();

function setup(directory: string) {
  const bundle = join(directory, "bundle");
  mkdirSync(bundle);
  const paths = { ...runtimePaths(bundle), bun: process.execPath };
  const entry = new URL("../../gateway/src/desktop-sidecar.ts", import.meta.url);
  writeFileSync(
    paths.gateway,
    `const child = Bun.spawn([process.execPath, ${JSON.stringify(fileURLToPath(entry))}, ...process.argv.slice(2)], {stdio:["inherit","inherit","inherit"]}); process.exit(await child.exited);\n`,
  );
  const logs = new Logs(join(directory, "logs"));

  const options: LocalDatabaseOptions = {
    directory,
    paths,
    env: serviceEnvironment(),
    signal: new AbortController().signal,
    supervisor: new Supervisor(logs),
  };

  return options;
}

test("a fresh SQLite desktop and its restart need no PostgreSQL runtime", async () => {
  const directory = temp("canopy-desktop-sqlite-fresh-");
  const options = setup(directory);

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

function legacyCluster(directory: string) {
  const data = join(directory, "postgres", "data");
  mkdirSync(data, { recursive: true });
  const marker = join(data, "PG_VERSION");
  writeFileSync(marker, "18\n");

  return marker;
}

test("an unmigrated desktop profile cannot start with a blank SQLite database", async () => {
  const directory = temp("canopy-desktop-unmigrated-");
  const options = setup(directory);
  const marker = legacyCluster(directory);

  try {
    await expect(prepareLocalDatabase(options)).rejects.toThrow(
      /no longer supports PostgreSQL.*last Canopy Desktop release.*SQLite/,
    );
    expect(existsSync(join(directory, "gateway.sqlite"))).toBe(false);
    expect(existsSync(join(directory, "gateway.sqlite.authority"))).toBe(false);
    expect(readFileSync(marker, "utf8")).toBe("18\n");
  } finally {
    await options.supervisor.stop();
  }
}, 30_000);

test("Local startup identifies an unmigrated cluster even without a vault", async () => {
  const directory = temp("canopy-desktop-legacy-no-vault-");
  legacyCluster(directory);
  const desktop = new DesktopRuntime(directory, runtimePaths(directory), null);

  try {
    await expect(desktop.configure({ mode: "local", bindHost: "127.0.0.1", allowNetwork: false })).rejects.toThrow(
      "no longer supports PostgreSQL",
    );
    expect(desktop.status.phase).toBe("error");
    expect(desktop.pids).toEqual([]);
  } finally {
    await desktop.stop();
  }
});

test("a verified SQLite profile reopens without touching a leftover PostgreSQL cluster", async () => {
  const directory = temp("canopy-desktop-migrated-");
  const options = setup(directory);

  try {
    const path = await prepareLocalDatabase(options);

    const identity = () => {
      using db = new Database(path, { readonly: true });

      return db.query("SELECT id FROM canopy_database_identity WHERE singleton=1").get();
    };

    const original = identity();
    expect(original).toBeTruthy();
    const marker = legacyCluster(directory);
    expect(await prepareLocalDatabase(options)).toBe(path);
    expect(identity()).toEqual(original);
    expect(readFileSync(marker, "utf8")).toBe("18\n");
  } finally {
    await options.supervisor.stop();
  }
}, 30_000);
