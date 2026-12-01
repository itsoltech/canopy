import { Database } from "bun:sqlite";
import { SQL } from "bun";
import { expect, test } from "bun:test";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PgClient } from "@effect/sql-pg";
import { Effect } from "effect";
import { dockerAvailable, startPostgres } from "@canopy/db/testing";
import { sqliteInstallationId } from "@canopy/db/sqlite-bootstrap";
import { tempDirs } from "@canopy/testing";
import { readUpdateRecord, superviseBinary, type UpdateRecord } from "@canopy/updater";

const tempDir = tempDirs();
const version = "2.0.0";
const deadline = 1500;
const fallback = "#!/bin/sh\nexit 40\n";

// The old supervisor already has the staged command and its previous executable. The simulated
// candidate uses the gateway's actual upgrade preflight and import. A separate exit controls when
// the application becomes ready, independently of a successful copy.
async function installation(previousGatewayDatabase?: "sqlite") {
  const directory = tempDir("canopy-gateway-binary-update-");
  const path = join(directory, "canopy-gateway");
  const env = { CANOPY_SQLITE_PATH: join(directory, "gateway.sqlite") };

  const candidate = `#!${process.execPath}
import { protectGatewaySqliteUpgrade } from ${JSON.stringify(import.meta.resolve("../src/updates/sqlite-upgrade.ts"))};
import { confirmStartup } from ${JSON.stringify(import.meta.resolve("@canopy/updater"))};
const path = Bun.env.CANOPY_SQLITE_PATH;
const migrate = Bun.argv[2] === "migrate";
try {
  await protectGatewaySqliteUpgrade(Bun.env, path, migrate ? "migrate" : "serve", { kind: "binary", path: Bun.main, version: "2.0.0" });
} catch {
  process.exit(1);
}
const { prepareGatewaySqlite, gatewayInstallationId } = await import(${JSON.stringify(import.meta.resolve("../src/sqlite-migrate.ts"))});
if (migrate || Bun.env.CANOPY_MIGRATE !== "0") await prepareGatewaySqlite(Bun.env, path);
if (migrate) process.exit(0);
if (!gatewayInstallationId(Bun.env, path)) process.exit(41);
if (Bun.argv[2] === "unhealthy") process.exit(42);
await confirmStartup(Bun.main, "2.0.0");
process.exit(0);
`;

  await writeFile(path, candidate, { mode: 0o700 });
  await writeFile(path + ".bak", fallback, { mode: 0o700 });

  const record: UpdateRecord = {
    commandId: "self-update",
    state: "restarting",
    previousVersion: "1.0.0",
    version,
    reason: "",
    ...(previousGatewayDatabase && { previousGatewayDatabase }),
  };

  await writeFile(path + ".update.json", JSON.stringify(record), { mode: 0o600 });

  const supervise = (args: string[], overrides: NodeJS.ProcessEnv) =>
    superviseBinary({ binaryPath: path, args, env: { ...env, ...overrides }, startupTimeoutMs: deadline, pollMs: 20 });

  return { path, file: env.CANOPY_SQLITE_PATH, supervise };
}

async function sourceDatabase() {
  const pg = await startPostgres({ migrated: true });

  const { port, database } = await Effect.runPromise(
    PgClient.PgClient.pipe(
      Effect.map((s) => s.config),
      Effect.provide(pg.layer),
    ),
  );

  const url = `postgres://postgres:test@127.0.0.1:${port}/${database}`;

  return { url, stop: pg.stop };
}

test.skipIf(!dockerAvailable || process.platform === "win32")(
  "the installed watchdog survives a slow PG import and retains the candidate if startup fails after fencing",
  async () => {
    const f = await installation();
    const pg = await sourceDatabase();

    try {
      let candidate: Promise<number>;
      {
        // Hold the real authority transaction across the old watchdog's deadline.
        using authority = new Database(f.file + ".authority", { create: true });
        authority.exec("BEGIN IMMEDIATE");
        candidate = f.supervise(["unhealthy"], { CANOPY_DATABASE_URL: pg.url });

        try {
          await Bun.sleep(deadline + 200);
          expect((await readUpdateRecord(f.path))?.state).toBe("migrating_database");
          expect(sqliteInstallationId(f.file)).toBeUndefined();
        } finally {
          authority.exec("ROLLBACK");
          await candidate;
        }
      }

      expect(await candidate).toBe(42);
      const id = sqliteInstallationId(f.file);
      expect(id).toBeTruthy();
      {
        await using source = new SQL(pg.url);
        const fences = await source`SELECT operation_id::text AS id, state FROM public.gateway_relocation_fence`;
        expect(fences).toHaveLength(1);
        expect(fences[0]).toEqual({ id, state: "committed" });
      }

      expect(await readUpdateRecord(f.path)).toMatchObject({ commandId: "self-update", state: "migrating_database" });
      expect(await readFile(f.path + ".bak", "utf8")).toBe(fallback);
      // A service-manager retry on the authoritative target needs neither the old owner nor the source.
      expect(await f.supervise([], { CANOPY_MIGRATE: "0", CANOPY_DATABASE_URL: "" })).toBe(0);
      expect(await readUpdateRecord(f.path)).toMatchObject({ commandId: "self-update", state: "succeeded" });
    } finally {
      await pg.stop();
    }
  },
  30_000,
);

test.skipIf(!dockerAvailable || process.platform === "win32")(
  "a separated runtime exits to its service manager for the credentialed pre-start migrator",
  async () => {
    const f = await installation();
    const pg = await sourceDatabase();

    try {
      expect(await f.supervise([], { CANOPY_MIGRATE: "0", CANOPY_DATABASE_URL: "" })).toBe(1);
      expect(sqliteInstallationId(f.file)).toBeUndefined();
      expect((await readUpdateRecord(f.path))?.state).toBe("migrating_database");

      const migrator = Bun.spawn([f.path, "migrate"], {
        env: { ...process.env, CANOPY_SQLITE_PATH: f.file, CANOPY_DATABASE_URL: pg.url },
        stdio: ["ignore", "ignore", "ignore"],
      });

      expect(await migrator.exited).toBe(0);
      expect(sqliteInstallationId(f.file)).toBeTruthy();
      expect((await readUpdateRecord(f.path))?.state).toBe("migrating_database");
      expect(await f.supervise([], { CANOPY_MIGRATE: "0", CANOPY_DATABASE_URL: "" })).toBe(0);
      expect((await readUpdateRecord(f.path))?.state).toBe("succeeded");
    } finally {
      await pg.stop();
    }
  },
  30_000,
);

test.skipIf(process.platform === "win32")(
  "a later unhealthy SQLite software update still restores the previous executable",
  async () => {
    const f = await installation("sqlite");
    expect(await f.supervise([], { CANOPY_MIGRATE: "0" })).toBe(40);
    expect(await readUpdateRecord(f.path)).toMatchObject({
      state: "failed",
      reason: expect.stringContaining("exit 41"),
    });
  },
);
