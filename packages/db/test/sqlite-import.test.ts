import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { Database } from "bun:sqlite";
import { PgClient } from "@effect/sql-pg";
import { Effect } from "effect";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importPostgresToSqlite, isImportedSqlite } from "../src/sqlite-import/index.ts";
import { sqliteArchiveVersion } from "../src/sqlite-schema/upgrade.ts";
import { SQLITE_SCHEMA_VERSION } from "../src/sqlite-schema/index.ts";
import { migrate } from "../src/migrations/index.ts";
import { dockerAvailable, startPostgres, type TestPostgres } from "../src/testing.ts";

describe.skipIf(!dockerAvailable)("PostgreSQL to SQLite cutover", () => {
  let pg: TestPostgres;
  let directory: string;
  let postgresUrl: string;
  let sqlitePath: string;
  const owner = "7bcc88d8-6ee4-4a46-8246-44763eae026d";
  const worker = Bun.randomUUIDv7();
  const command = Bun.randomUUIDv7();
  // Protobuf Command containing runBotTurn with one connector tool named "search".
  const payload = Buffer.from("f2330a52082206736561726368", "hex");
  const body = randomBytes(384 * 1024);
  const digest = createHash("sha256").update(body).digest("hex");
  const importSource = () => importPostgresToSqlite({ postgresUrl, sqlitePath });
  const readSource = () => new SQL(postgresUrl, { max: 1 });

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "canopy-sqlite-import-"));
    sqlitePath = join(directory, "gateway.sqlite");
    pg = await startPostgres({ migrated: true });

    const config = await Effect.runPromise(
      Effect.map(PgClient.PgClient, (sql) => sql.config).pipe(Effect.provide(pg.layer)),
    );

    postgresUrl = `postgres://postgres:test@127.0.0.1:${config.port}/${config.database}`;
  }, 60_000);

  afterAll(async () => {
    await pg?.stop();

    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  test("rejects a running legacy gateway without leaving a source fence or publishing the database", async () => {
    await using gateway = readSource();
    await gateway`SELECT pg_advisory_lock_shared(hashtextextended('canopy.gateway_relocation.runtime',0))`;
    await expect(importSource()).rejects.toThrow("gateway or relocation is active");
    expect(await gateway`SELECT state FROM gateway_relocation_fence`).toHaveLength(0);
    expect(existsSync(sqlitePath)).toBe(false);
  });

  test("refuses a source whose configured schema shadows the Canopy data in public", async () => {
    {
      await using source = readSource();
      await source`CREATE SCHEMA other_gateway`;
      await source`CREATE TABLE other_gateway.threads (id uuid)`;
    }

    try {
      const configured = new URL(postgresUrl);
      configured.searchParams.set("options", "-c search_path=other_gateway,public");
      await expect(importPostgresToSqlite({ postgresUrl: configured.href, sqlitePath })).rejects.toThrow("search path");
      {
        await using source = readSource();
        await source`ALTER DATABASE ${source(new URL(postgresUrl).pathname.slice(1))} SET search_path TO other_gateway,public`;
      }

      await expect(importSource()).rejects.toThrow("search path");
      expect(existsSync(sqlitePath)).toBe(false);
    } finally {
      await using source = readSource();
      await source`ALTER DATABASE ${source(new URL(postgresUrl).pathname.slice(1))} RESET search_path`;
      await source`DROP SCHEMA other_gateway CASCADE`;
      expect(await source`SELECT state FROM public.gateway_relocation_fence`).toHaveLength(0);
    }
  });

  test("refuses a second runtime role whose database-specific search path serves a shadow table", async () => {
    const role = "canopy_test_" + crypto.randomUUID().replaceAll("-", "");
    const database = new URL(postgresUrl).pathname.slice(1);
    {
      await using source = readSource();
      await source`CREATE ROLE ${source(role)} LOGIN`;
      await source`CREATE SCHEMA other_gateway AUTHORIZATION ${source(role)}`;
      await source`CREATE TABLE other_gateway.threads (id uuid)`;
      await source`ALTER ROLE ${source(role)} SET search_path TO public`;
      await source`ALTER ROLE ${source(role)} IN DATABASE ${source(database)} SET search_path TO other_gateway,public`;
    }

    try {
      await expect(importPostgresToSqlite({ postgresUrl, sqlitePath, legacyRuntimeRole: role })).rejects.toThrow(
        "search path shadows",
      );
      expect(existsSync(sqlitePath)).toBe(false);
    } finally {
      await using source = readSource();
      await source`DROP SCHEMA other_gateway CASCADE`;
      await source`DROP ROLE ${source(role)}`;
      expect(await source`SELECT state FROM gateway_relocation_fence`).toHaveLength(0);
    }
  });

  test("rejects schema drift despite a current migration ledger", async () => {
    {
      await using source = readSource();
      await source`ALTER TABLE users ALTER COLUMN display_name TYPE varchar`;
    }

    try {
      await expect(importSource()).rejects.toThrow("application columns do not match");
      expect(existsSync(sqlitePath)).toBe(false);
    } finally {
      await using source = readSource();
      expect(await source`SELECT state FROM gateway_relocation_fence`).toHaveLength(0);
      await source`ALTER TABLE users ALTER COLUMN display_name TYPE text`;
    }
  });

  test("rejects a v245 ledger on a different catalog before running PostgreSQL backfills", async () => {
    const target = join(directory, "mismatched-source.sqlite");

    const ledger = await (async () => {
      await using db = readSource();

      const [current] = await db<{ name: string; created: string }[]>`DELETE FROM schema_migrations
        WHERE migration_id=246 RETURNING name,created_at::text AS created`;

      if (!current) throw new Error("Missing test migration");

      return current;
    })();

    let prepared = false;

    try {
      await expect(
        importPostgresToSqlite({
          postgresUrl,
          sqlitePath: target,
          prepareSource: async () => {
            prepared = true;
          },
        }),
      ).rejects.toThrow("application columns do not match");
      expect(prepared).toBe(false);
      expect(existsSync(target + ".postgres-import")).toBe(false);
    } finally {
      await using db = readSource();
      await db`INSERT INTO schema_migrations(migration_id,name,created_at) VALUES(246,${ledger.name},${ledger.created}::timestamptz)`;
    }
  });

  test("rejects a corrupt blob before fencing, then transfers and verifies the repaired source", async () => {
    const thread = crypto.randomUUID();
    const issueAccount = crypto.randomUUID();

    {
      await using source = readSource();
      await source`INSERT INTO users (id,email,display_name,role,created_at)
        VALUES (${owner.toUpperCase()}::uuid,'import@example.test','Import','user','2024-01-02T03:04:05.123456Z')`;
      await source`INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES(${worker}::uuid,${owner}::uuid,'worker',${owner.toUpperCase()})`;
      await source`INSERT INTO worker_commands(id,worker_id,kind,payload,expires_at)
        VALUES(${command}::uuid,${worker}::uuid,'runBotTurn',${payload},'infinity')`;
      await source`INSERT INTO worker_configs(worker_id,version,config,updated_by)
        VALUES (${worker}::uuid,9007199254740993,'{"n":9007199254740993.0001,"profiles":[{"id":"profile","displayName":"Test"}]}'::jsonb,${owner}::uuid)`;
      await source`INSERT INTO worker_environments(worker_id,manual_tags,supported,reported_at)
        VALUES (${worker}::uuid,ARRAY['x,y','Zażółć',NULL],true,'infinity')`;
      await source`INSERT INTO blobs(sha256,size_bytes,data) VALUES(${digest},${body.length + 1},${body})`;
      await source`SELECT setval('connector_audit_id_seq',9007199254740995,true)`;
      // Reconstruct the v243 predecessor including its schema, before replaying 244-246.
      await source`DROP INDEX bot_channel_inputs_applied_turn,bot_channel_messages_source`;
      await source`ALTER TABLE bot_messages DROP COLUMN messenger_label,DROP COLUMN messenger_body`;
      await source`ALTER TABLE bot_channel_messages DROP COLUMN author_name`;
      await source`DROP TRIGGER revoke_telegram_channel_history ON bot_channel_routes`;
      await source`DROP FUNCTION revoke_telegram_channel_history()`;
      await source`DROP TABLE telegram_channel_history`;
      await source`DELETE FROM schema_migrations WHERE migration_id>243`;
    }

    await expect(
      importPostgresToSqlite({
        postgresUrl,
        sqlitePath,
        prepareSource: async () => {
          await Effect.runPromise(migrate.pipe(Effect.provide(pg.layer)));
        },
      }),
    ).rejects.toThrow("Content hash or size mismatch in blobs");
    expect(existsSync(sqlitePath)).toBe(false);
    {
      await using source = readSource();
      expect(await source`SELECT state FROM gateway_relocation_fence`).toHaveLength(0);
      expect(await source`SELECT max(migration_id) AS version FROM schema_migrations`).toEqual([{ version: 246 }]);

      const bot = crypto.randomUUID(),
        account = crypto.randomUUID(),
        route = crypto.randomUUID();

      await source`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
        VALUES(${bot}::uuid,${owner}::uuid,'import','{}','codex','default')`;
      await source`INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials)
        VALUES(${account}::uuid,${owner}::uuid,'test','telegram','group',''::bytea),
          (gen_random_uuid(),${owner}::uuid,'Bot','discord','discord:100000000000000001',''::bytea)`;
      await source`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids)
        VALUES(${route}::uuid,${owner}::uuid,${bot}::uuid,${account}::uuid,'{-800}','{42}')`;
      await source`INSERT INTO telegram_channel_history(route_id,channel_id,message_id,author_id,author_name,text,provider_timestamp,update_id)
        VALUES(${route}::uuid,'-800',17,'42',repeat('🌱',256),repeat('ą',4096),'987',9007199254740993)`;
      const project = crypto.randomUUID();

      const input = JSON.stringify({
        message: "#APP-3",
        mentions: [
          {
            kind: "MENTION_KIND_ISSUE",
            name: "APP-3",
            source: issueAccount,
            end: 6,
            path: "https://linear.app/team/issue/APP-3",
            issue: { provider: "linear", title: "Save drafts" },
          },
        ],
      });

      await source`INSERT INTO projects(id,name,slug,owner_user_id) VALUES(${project}::uuid,'Work','work',${owner}::uuid)`;
      await source`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status)
        VALUES(${thread}::uuid,${project}::uuid,${thread}::uuid,${owner}::uuid,'main','gateway','openai','idle')`;
      await source`INSERT INTO turns(id,thread_id,ordinal,trigger,status,input,author_user_id)
        VALUES(gen_random_uuid(),${thread}::uuid,1,'user','interrupted',${input}::text::jsonb,${owner}::uuid)`;
      await source`UPDATE blobs SET size_bytes=${body.length} WHERE sha256=${digest}`;
    }

    // Terminate at the actual filesystem publication boundary after verification and PG commit.
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `
      import { mock } from "bun:test";
      import * as fs from "node:fs";
      const [path,url] = process.argv.slice(1);
      const real = { ...fs };
      mock.module("node:fs", () => ({ ...real, linkSync: (from, to) => {
        if (to === path) process.exit(91);
        real.linkSync(from,to);
      } }));
      const { importPostgresToSqlite } = await import(${JSON.stringify(new URL("../src/sqlite-import/index.ts", import.meta.url).href)});
      await importPostgresToSqlite({ postgresUrl: url, sqlitePath: path });`,
        sqlitePath,
        postgresUrl,
      ],
      { stdout: "ignore", stderr: "pipe" },
    );

    if ((await child.exited) !== 91) throw new Error(await new Response(child.stderr).text());
    expect(existsSync(sqlitePath)).toBe(false);
    {
      await using source = readSource();
      using receipt = new Database(sqlitePath + ".postgres-import", { readonly: true });

      const row = receipt
        .query<{ operation: string; published: number }, []>("SELECT operation,published FROM import_receipt")
        .get()!;

      expect(row.published).toBe(0);
      expect(await source`SELECT operation_id::text,state FROM gateway_relocation_fence`).toEqual([
        { operation_id: row.operation, state: "committed" },
      ]);
    }

    await importSource();
    expect(isImportedSqlite(sqlitePath)).toBe(true);

    if (process.platform !== "win32") expect(statSync(sqlitePath).mode & 0o777).toBe(0o600);
    {
      using db = new Database(sqlitePath, { readonly: true });
      expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
      expect(db.query("SELECT policy_paused_turn_id FROM threads WHERE id=?").values(thread)).toEqual([[null]]);
      expect(db.query("SELECT thread_id,account_id,issue_key FROM issue_thread_mentions").values()).toEqual([
        [thread, issueAccount, "APP-3"],
      ]);
      expect(db.query("SELECT turn_id FROM worker_update_interrupts").values()).toEqual([]);
      expect(db.query("SELECT job_id FROM worker_pool_boat_bases").values()).toEqual([]);
      expect(db.query("SELECT owner_user_id FROM worker_pool_network").values()).toEqual([]);
      expect(db.query("SELECT id FROM personal_vault_entries").values()).toEqual([]);
      expect(db.query("SELECT id FROM personal_vault_grants").values()).toEqual([]);
      expect(db.query("SELECT id FROM bot_connector_batches").values()).toEqual([]);
      expect(db.query("SELECT id FROM personal_vault_requests").values()).toEqual([]);
      expect(db.query("SELECT id FROM automation_flows").values()).toEqual([]);
      expect(db.query("SELECT thread_id FROM automation_threads").values()).toEqual([]);
      expect(db.query("SELECT id FROM automation_runs").values()).toEqual([]);
      expect(db.query("SELECT flow_id FROM automation_scenarios").values()).toEqual([]);
      expect(db.query("SELECT resource FROM autoresearch_cleanup").values()).toEqual([]);
      expect(db.query("SELECT id FROM autoresearch_deleted").values()).toEqual([]);
      expect(db.query("SELECT id FROM autoresearch_plans").values()).toEqual([]);
      expect(db.query("SELECT id FROM autoresearch_runs").values()).toEqual([]);
      expect(db.query("SELECT run_id FROM autoresearch_sources").values()).toEqual([]);
      expect(db.query("SELECT id FROM autoresearch_templates").values()).toEqual([]);
      expect(db.query("SELECT thread_id FROM autoresearch_threads").values()).toEqual([]);
      expect(db.query("SELECT run_id FROM autoresearch_trials").values()).toEqual([]);
      expect(db.query("SELECT worktree_id FROM autoresearch_worktrees").values()).toEqual([]);
      expect(db.query("SELECT external_id FROM messenger_accounts WHERE provider='discord'").values()).toEqual([
        ["discord:100000000000000001"],
      ]);
      expect(db.query("SELECT account_id FROM messenger_display_names").values()).toEqual([]);
      expect(db.query("SELECT account_id FROM discord_account_owners").values()).toEqual([]);
      expect(db.query("SELECT owner_user_id FROM external_mcp_settings").values()).toEqual([]);
      expect(db.query("SELECT history_generation FROM bots WHERE client_request_id='import'").values()).toEqual([[""]]);
      expect(
        db
          .query(`SELECT c.payload,s.wire_size FROM worker_commands c
          JOIN bot_command_tool_storage s ON s.command_id=c.id WHERE c.id=?`)
          .values(command),
      ).toEqual([[payload, null]]);
      expect(
        db.query("SELECT author_name,text,update_id FROM telegram_channel_history").safeIntegers(true).values(),
      ).toEqual([["🌱".repeat(256), "ą".repeat(4096), 9007199254740993n]]);
      expect(db.query("SELECT id,created_at FROM users WHERE id=?").values(owner.toUpperCase())).toEqual([
        [owner, "2024-01-02T03:04:05.123456Z"],
      ]);
      expect(
        db
          .query("SELECT owner_user_id,credential_hash FROM workers WHERE owner_user_id=? AND credential_hash=?")
          .values(owner.toUpperCase(), owner.toUpperCase()),
      ).toEqual([[owner, owner.toUpperCase()]]);
      expect(db.query("SELECT id FROM workers WHERE credential_hash=?").values(owner)).toEqual([]);
      expect(
        db
          .query("SELECT version,config,profile_names FROM worker_configs WHERE worker_id=?")
          .safeIntegers(true)
          .values(worker),
      ).toEqual([
        [
          9007199254740993n,
          '{"n": 9007199254740993.0001, "profiles": [{"id": "profile", "displayName": "Test"}]}',
          '{"profile": "Test"}',
        ],
      ]);
      expect(
        db.query("SELECT manual_tags,supported,reported_at FROM worker_environments WHERE worker_id=?").values(worker),
      ).toEqual([['["x,y","Zażółć",null]', 1, "infinity"]]);
      expect(db.query("SELECT data FROM blobs WHERE sha256=?").values(digest)[0]?.[0]).toEqual(body);
      expect(
        db.query("SELECT seq FROM sqlite_sequence WHERE name='connector_audit'").safeIntegers(true).values(),
      ).toEqual([[9007199254740995n]]);
      expect(db.query("SELECT * FROM gateway_relocation_fence").all()).toEqual([]);
    }

    {
      await using source = readSource();
      expect(await source`SELECT state FROM gateway_relocation_fence`).toEqual([{ state: "committed" }]);
      expect(await source`SELECT octet_length(data) AS n FROM blobs WHERE sha256=${digest}`).toEqual([
        { n: body.length },
      ]);
    }

    await expect(importPostgresToSqlite({ postgresUrl, sqlitePath: sqlitePath + ".duplicate" })).rejects.toThrow(
      "different relocation",
    );
    expect(existsSync(sqlitePath + ".duplicate")).toBe(false);
    await importPostgresToSqlite({ postgresUrl: "offline", sqlitePath });
    renameSync(sqlitePath, sqlitePath + ".backup");
    expect(() => isImportedSqlite(sqlitePath)).toThrow("Previously imported SQLite database is missing");
    {
      using unrelated = new Database(sqlitePath, { create: true });
      unrelated.run("CREATE TABLE unrelated (id INTEGER)");
    }

    expect(() => isImportedSqlite(sqlitePath)).toThrow("Invalid SQLite import receipt or target");
  }, 60_000);
});
