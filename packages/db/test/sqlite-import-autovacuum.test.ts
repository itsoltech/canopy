import { expect, test } from "bun:test";
import { SQL } from "bun";
import { Database } from "bun:sqlite";
import { PgClient } from "@effect/sql-pg";
import { Effect, Redacted } from "effect";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "../src/migrations/index.ts";
import { importPostgresToSqlite } from "../src/sqlite-import/index.ts";
import { dockerAvailable } from "../src/testing.ts";
import { startTestPostgresServer, testAdmin } from "../src/testing-server.ts";

async function waitForVacuum(admin: SQL, database: string, relation: number, automatic: boolean) {
  const deadline = Date.now() + 15_000;

  do {
    const [row] = await admin<{ pid: number }[]>`SELECT a.pid FROM pg_stat_progress_vacuum p
      JOIN pg_stat_activity a USING(pid,datid) WHERE a.datname=${database} AND p.relid=${relation}
        AND a.backend_type=${automatic ? "autovacuum worker" : "client backend"}`;

    if (row) return row.pid;
    await Bun.sleep(25);
  } while (Date.now() < deadline);

  throw new Error("The PostgreSQL fixture did not enter VACUUM on the import source");
}

test.skipIf(!dockerAvailable)(
  "a non-superuser imports while PostgreSQL vacuums a target table, and rejects user VACUUM",
  async () => {
    // The launcher interval is cluster-wide. Own the server instead of changing a shared test cluster.
    const server = await startTestPostgresServer(17);
    const directory = mkdtempSync(join(tmpdir(), "canopy-import-vacuum-"));
    const database = "canopy_source";
    const username = "canopy_owner";
    const sqlitePath = join(directory, "gateway.sqlite");

    try {
      await using admin = testAdmin(server.port);
      await admin`CREATE ROLE canopy_owner LOGIN PASSWORD 'test'`;
      await admin`CREATE DATABASE canopy_source OWNER canopy_owner`;
      await admin`ALTER SYSTEM SET autovacuum_naptime='1s'`;
      await admin`SELECT pg_reload_conf()`;
      const options = { host: "127.0.0.1", port: server.port, username, database, password: Redacted.make("test") };
      await Effect.runPromise(migrate.pipe(Effect.provide(PgClient.layer(options))));
      const url = new URL(`postgres://${username}:test@127.0.0.1:${server.port}/${database}`);
      const runImport = () => importPostgresToSqlite({ postgresUrl: url.href, sqlitePath });
      let users: number;
      {
        await using owner = new SQL(url, { max: 1 });
        await owner`ALTER TABLE users SET (autovacuum_enabled=false)`;
        await owner`INSERT INTO users(id,email,display_name,role)
          SELECT gen_random_uuid(), n::text,repeat('v',1500),'user' FROM generate_series(1,1500)n`;
        await owner`ALTER TABLE users SET (autovacuum_vacuum_insert_threshold=0,autovacuum_vacuum_insert_scale_factor=0,
          autovacuum_analyze_threshold=10000,autovacuum_vacuum_cost_delay=20,autovacuum_vacuum_cost_limit=1,
          autovacuum_enabled=true)`;
        await owner`SELECT pg_stat_force_next_flush()`;
        const [table] = await owner<{ oid: number }[]>`SELECT 'users'::regclass::oid AS oid`;
        users = table!.oid;
        const pid = await waitForVacuum(admin, database, users, true);
        expect(
          await owner`SELECT backend_type,usesysid,pg_has_role(current_user,'pg_read_all_stats','MEMBER') AS reader
          FROM pg_stat_activity WHERE pid=${pid}`,
        ).toEqual([{ backend_type: null, usesysid: null, reader: false }]);
        expect(await owner`SELECT EXISTS(SELECT FROM pg_stat_progress_vacuum WHERE pid=${pid}) AS active`).toEqual([
          { active: true },
        ]);
      }

      // An authenticated VACUUM retains its login OID even when the owner cannot see its command.
      const manualUrl = new URL(url);
      manualUrl.username = "postgres";
      {
        await using other = new SQL(manualUrl, { max: 1 });
        await other`CREATE TEMP TABLE manual(payload text)`;
        await other`INSERT INTO manual SELECT repeat('m',1500) FROM generate_series(1,1500)`;
        await other`SET vacuum_cost_delay=20`;
        await other`SET vacuum_cost_limit=1`;
        const [manual] = await other<{ oid: number }[]>`SELECT 'manual'::regclass::oid AS oid`;
        const pending = other`VACUUM manual`.execute();

        const finished = pending.then(
          () => "done",
          () => "cancelled",
        );

        const pid = await waitForVacuum(admin, database, manual!.oid, false);

        try {
          await expect(runImport()).rejects.toThrow("other clients or prepared transactions");
        } finally {
          await admin`SELECT pg_cancel_backend(${pid})`;
          await finished;
        }
      }

      const automatic = await waitForVacuum(admin, database, users, true);
      expect(
        await admin`SELECT EXISTS(SELECT FROM pg_locks WHERE pid=${automatic}
        AND relation=${users} AND mode='ShareUpdateExclusiveLock' AND granted) AS locked`,
      ).toEqual([{ locked: true }]);
      await runImport();
      using db = new Database(sqlitePath, { readonly: true });
      expect(db.query("SELECT count(*) FROM users").values()).toEqual([[1500]]);
      await using owner = new SQL(url);
      expect(await owner`SELECT state FROM gateway_relocation_fence`).toEqual([{ state: "committed" }]);
    } finally {
      await server.stop();
      rmSync(directory, { recursive: true, force: true });
    }
  },
  60_000,
);
