import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDirs } from "@canopy/testing";
import { runtimePaths } from "../src/runtime/launch.ts";
import { serviceEnvironment } from "../src/runtime/config.ts";
import { Logs } from "../src/runtime/log.ts";
import { prepareLocalDatabase, type LocalDatabaseOptions } from "../src/runtime/local-database.ts";
import { Supervisor } from "../src/runtime/process.ts";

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
