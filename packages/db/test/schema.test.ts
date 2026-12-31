import { describe, expect, test } from "bun:test";
import { Effect, ManagedRuntime } from "effect";
import { Migrator, SqlClient } from "effect/sql";
import { migrate, migrations } from "../src/index.ts";
import { POSTGRES_BASELINE_MIGRATION } from "../src/sqlite-schema/index.ts";
import { dockerAvailable, startPostgres } from "../src/testing.ts";
import { expectedSchemaMigrations } from "./support/migration-history.ts";

const through = (last: number) =>
  Migrator.make({})({
    loader: migrations.pipe(Effect.map((all) => all.filter(([id]) => id <= last))),
    table: "schema_migrations",
  });

describe.skipIf(!dockerAvailable)("PostgreSQL 17 baseline migrations", () => {
  test("clean 0001 -> 0246 replay matches the frozen migration ledger and is idempotent", async () => {
    const pg = await startPostgres();
    const runtime = ManagedRuntime.make(pg.layer);

    try {
      const applied = await runtime.runPromise(migrate);
      expect(applied.map(([id, name]) => `${id}_${name}`)).toEqual(expectedSchemaMigrations);
      expect(applied.at(-1)?.[0]).toBe(POSTGRES_BASELINE_MIGRATION);
      expect(await runtime.runPromise(migrate)).toEqual([]);
    } finally {
      await runtime.dispose();
      await pg.stop();
    }
  }, 60_000);

  test("a populated legacy v188 source upgrades cleanly to the 0246 SQLite import baseline", async () => {
    const pg = await startPostgres();
    const runtime = ManagedRuntime.make(pg.layer);

    try {
      const prefix = await runtime.runPromise(through(188));
      expect(prefix.at(-1)).toEqual([188, "gateway_relocation"]);

      const owner = Bun.randomUUIDv7();
      const worker = Bun.randomUUIDv7();
      const project = Bun.randomUUIDv7();
      const workspace = Bun.randomUUIDv7();
      const thread = Bun.randomUUIDv7();
      const bot = Bun.randomUUIDv7();

      await runtime.runPromise(
        SqlClient.SqlClient.use((sql) =>
          Effect.gen(function* () {
            yield* sql`INSERT INTO users (id, email, display_name, role) VALUES (${owner}::uuid, 'legacy@example.test', 'Legacy', 'user')`;
            yield* sql`INSERT INTO workers (id, owner_user_id, name, credential_hash) VALUES (${worker}::uuid, ${owner}::uuid, 'worker', 'hash')`;
            yield* sql`INSERT INTO projects (id, owner_user_id, name, slug) VALUES (${project}::uuid, ${owner}::uuid, 'Project', 'project')`;
            yield* sql`INSERT INTO project_workspaces (id, project_id, worker_id, root_path) VALUES (${workspace}::uuid, ${project}::uuid, ${worker}::uuid, '/repo')`;
            yield* sql`INSERT INTO threads (id, project_id, owner_user_id, kind, root_thread_id, runtime, provider, worker_id, workspace_id, cwd, status)
              VALUES (${thread}::uuid, ${project}::uuid, ${owner}::uuid, 'main', ${thread}::uuid, 'worker', 'claude', ${worker}::uuid, ${workspace}::uuid, '/repo', 'idle')`;
            yield* sql`INSERT INTO bots (id, owner_user_id, client_request_id, configuration, provider, provider_instance)
              VALUES (${bot}::uuid, ${owner}::uuid, 'legacy-bot', '{}', 'codex', 'default')`;
          }),
        ),
      );

      const remaining = await runtime.runPromise(migrate);
      expect([...prefix, ...remaining].map(([id, name]) => `${id}_${name}`)).toEqual(expectedSchemaMigrations);
      expect(await runtime.runPromise(migrate)).toEqual([]);

      const rows = await runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{ max_id: number; threads: string; bots: string }>`
              SELECT
                (SELECT max(migration_id) FROM schema_migrations) AS max_id,
                (SELECT count(*)::text FROM threads WHERE id = ${thread}::uuid) AS threads,
                (SELECT count(*)::text FROM bots WHERE id = ${bot}::uuid) AS bots`,
        ),
      );

      expect(rows).toEqual([{ max_id: POSTGRES_BASELINE_MIGRATION, threads: "1", bots: "1" }]);
    } finally {
      await runtime.dispose();
      await pg.stop();
    }
  }, 60_000);
});
