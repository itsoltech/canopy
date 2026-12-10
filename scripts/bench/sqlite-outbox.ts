import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { Array as Arr, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { gatewayRuntime } from "../../apps/gateway/src/runtime.ts";
import { benchmarkCommand, readOutbox } from "./outbox-workload.ts";
import { ids } from "./seed.ts";

if (!process.argv.includes("--run")) throw new Error("Opt in with --run to create a private SQLite database.");

const pending = 4096,
  completed = 16384;

const fixture = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${ids.owner},'outbox@example.invalid','Owner','user')`;
  yield* sql`INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES(${ids.worker},${ids.owner},'Worker','fixture')`;
  const project = Bun.randomUUIDv7();
  yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES(${project},${ids.owner},'Project','project')`;
  const workspace = Bun.randomUUIDv7();
  yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(${workspace},${project},${ids.worker},'/benchmark/project')`;
  yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,worker_id,workspace_id,cwd)
    VALUES(${ids.thread},${ids.thread},${project},${ids.owner},'main','worker','codex','idle',${ids.worker},${workspace},'/benchmark/project')`;
  const now = Date.now();
  const expires = new Date(now + 86400000);

  for (let offset = 0; offset < pending; offset += 128) {
    const rows = Arr.makeBy(128, (n) => ({
      ...benchmarkCommand(offset + n),
      thread_id: ids.thread,
      worker_id: ids.worker,
      kind: "unloadThread",
      created_at: new Date(now - offset - n),
      expires_at: expires,
    }));

    yield* sql`INSERT INTO worker_commands ${sql.insert(rows)}`;
  }

  yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${completed})
      INSERT INTO worker_commands(id,worker_id,kind,payload,status,expires_at,completed_at)
      SELECT canopy_random_uuid(),${ids.worker},'unloadThread',x'','completed',${new Date(now - 8 * 86400000)},${new Date(now - 8 * 86400000)} FROM n`;
  yield* sql`ANALYZE`;
});

const directory = await mkdtemp(join(tmpdir(), "canopy-sqlite-outbox-"));

try {
  const file = join(directory, "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });

  const runtime = gatewayRuntime(
    { CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: Buffer.alloc(32, 1).toString("base64") },
    { databaseDiagnostics: false },
  );

  try {
    await runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.withTransaction(fixture)));
    const results = [];

    for (const all of [false, true]) {
      const times = [];
      let returned = 0;

      for (let i = 0; i < 22; i++) {
        const start = performance.now();
        returned = await readOutbox(runtime, all);

        if (i >= 2) times.push(performance.now() - start);
      }

      if (returned !== (all ? pending : 2048)) throw new Error("Unexpected number of pending commands");
      results.push({
        operation: all ? "outbox/full-read" : "outbox/first-page",
        returned,
        p95Ms: times.toSorted((a, b) => a - b)[18],
      });
    }

    console.log(JSON.stringify({ engine: "sqlite", pending, completed, warmups: 2, iterations: 20, results }, null, 2));
  } finally {
    await runtime.dispose();
  }
} finally {
  await rm(directory, { force: true, recursive: true });
}
