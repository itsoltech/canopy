import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../packages/db/src/sqlite-schema/index.ts";
import { checkReferences } from "../src/migration/consolidation-sqlite-references.ts";

test("staged nested credentials use only approved source identities and preserve adjacent 64-bit JSON numbers", async () => {
  const path = join(tempDir("canopy-join-secrets-"), "gateway.sqlite");

  const owner = crypto.randomUUID(),
    source = crypto.randomUUID(),
    target = crypto.randomUUID(),
    unrelated = crypto.randomUUID();

  {
    using db = new Database(path, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);
    // A real destination secret with the same UUID as a dangling source ref must remain inaccessible.
    db.query(
      "INSERT INTO secrets(id,owner_user_id,created_by,name,key_id,ciphertext) VALUES(?,?,?,'unrelated','env-v1',x'')",
    ).run(unrelated, owner, owner);
  }

  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      for (const table of [
        "provider_instances",
        "provider_instance_workers",
        "worker_configs",
        "worker_config_history",
        "connector_accounts",
        "bot_mcp_servers",
        "secrets",
        "schedules",
        "project_workspaces",
        "worktree_settings",
        "projects",
        "workers",
        "bots",
      ]) {
        yield* sql.unsafe(
          `CREATE TEMP TABLE cc_${table} AS SELECT *,NULL AS __source_key FROM main.${table} WHERE false`,
        );
      }

      yield* sql`CREATE TEMP TABLE cc_merge(table_name TEXT,source_id TEXT,target_id TEXT)`;
      yield* sql`INSERT INTO cc_merge VALUES('secrets',${source},${target})`;
      const config = (ref: string) => `{"version":9007199254740993,"auth":[{"secretRef":"${ref}"}]}`;
      yield* sql`INSERT INTO cc_worker_configs(__source_key,config) VALUES('mapped',${config(source)}),('missing',${config(unrelated)})`;
      expect(yield* checkReferences(sql)).toEqual([
        { table: "worker_configs", key: "missing", reason: "unmapped_secret_reference" },
      ]);

      const rows = yield* sql<{ ref: string; version: string }>`SELECT config->>'$.auth[0].secretRef' AS ref,
      config->'$.version' AS version FROM cc_worker_configs ORDER BY __source_key`;

      expect(rows).toEqual([
        { ref: target, version: "9007199254740993" },
        { ref: unrelated, version: "9007199254740993" },
      ]);
    }).pipe(Effect.provide(sqliteLayer(path))),
  );
});
