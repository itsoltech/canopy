import { LinkedComputers } from "../src/computers/runtime.ts";
import { ComputerStore } from "../src/computers/store.ts";
import { NetworkAccess } from "../src/network/network.ts";
import { create } from "@bufbuild/protobuf";
import { GatewayStore } from "../src/store/index.ts";
import { Provider, ui } from "@canopy/contracts";
import { withReadSnapshot, withSqliteReadOffload } from "@canopy/db/sqlite-client";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDir } from "@canopy/testing";
import { expect, test } from "bun:test";
import { Deferred, Effect, Fiber, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { join } from "node:path";
import { GatewayCore } from "../src/core/core.ts";
import { ProcessDiagnostics } from "../src/diagnostics/process.ts";
import { RpcCollector } from "../src/diagnostics/collector.ts";
import { DiagnosticsStore } from "../src/diagnostics/store.ts";
import { DiagnosticsHistory } from "../src/diagnostics/history.ts";
import { decodeRollup, encodeRollup } from "../src/diagnostics/rollup.ts";
import { pruneDatabase } from "../src/maintenance/prune.ts";
import { compactStorage } from "../src/maintenance/storage-compaction.ts";
import { ensureDevUser, gatewayRuntime } from "../src/runtime.ts";

async function fresh() {
  const dir = tempDir("canopy-maintenance-");
  const file = join(dir, "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });

  const open = () =>
    gatewayRuntime({ CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: Buffer.alloc(32).toString("base64") });

  const runtime = open();
  const owner = await ensureDevUser(runtime, "owner@example.test");
  const store = new DiagnosticsStore(runtime, owner, "home");

  return { dir, runtime, owner, store, open };
}

const old = "2001-02-03T04:05:06.123456Z";

test("fresh SQLite diagnostics restore, merge competing writes, and reset paged history after restart", async () => {
  const { dir, runtime, owner, store, open } = await fresh();
  const second = open();

  const core = new GatewayCore({
    runtime,
    instanceId: crypto.randomUUID(),
    userId: owner,
    diagnosticsLogDirectory: join(dir, "logs"),
  });

  const at = Math.floor(Date.now() / 3600000) * 3600000 - 3600000;
  const state = create(ui.DiagnosticsStateSchema, { schemaVersion: 1 });

  try {
    await core.diagnostics.start();
    await core.diagnostics.persistence!.start();
    expect(core.diagnostics.persistence!.status).toBe("saved");
    await store.initialize(state);

    const write = (target: DiagnosticsStore, id: string, count: bigint) => {
      const process = create(ui.DiagnosticsProcessSchema, {
        processId: id,
        session: id,
        sequence: 9007199254740993n,
        series: [{ methodId: 1, completed: count }],
      });

      return target.write(
        Array.from({ length: 10 }, (_, i) => ({ at: at + i * 60000, processes: [process] })),
        create(ui.DiagnosticsStateSchema, { ...state, watermarks: [process] }),
      );
    };

    await Promise.all([
      write(store, "gateway", 9007199254740993n),
      write(new DiagnosticsStore(second, owner, "home"), "worker", 1n),
    ]);
    await write(store, "worker", 1n);

    const hourly = await store.query<{ payload: Uint8Array }>(
      "SELECT payload FROM diagnostics_rollups WHERE computer_id='home' AND resolution=3600",
    );

    expect(
      decodeRollup(hourly[0]!.payload).processes.find((p) => p.processId === "gateway")?.series[0]?.completed,
    ).toBe(90071992547409930n);
    expect((await store.state())?.watermarks.map((w) => w.processId).sort()).toEqual(["gateway", "worker"]);
  } finally {
    await core.diagnostics.stop();
    await runtime.dispose();
    await second.dispose();
  }

  const reopened = open();

  try {
    const restarted = new DiagnosticsStore(reopened, owner, "home");
    await restarted.reset(state, crypto.randomUUID(), "gateway");
    const pages = [];

    for await (const minute of restarted.history(at, at + 9 * 60000))
      pages.push(minute.rollup.processes.map((p) => p.processId));
    expect(pages).toEqual(Array.from({ length: 10 }, () => ["worker"]));
    expect(
      (await restarted.query("SELECT 1 FROM audit_log WHERE action='diagnostics.reset' AND actor_user_id=$1", [owner]))
        .length,
    ).toBe(1);
  } finally {
    await reopened.dispose();
  }
});

test("SQLite retention claims a bounded owner batch once and rolls back its durable lease with the data", async () => {
  const { runtime, owner, open, store } = await fresh();
  const second = open();

  try {
    const other = await ensureDevUser(runtime, "other@example.test");

    for (const user of [owner, other]) {
      await store.query("INSERT INTO computer_thread_clock(owner_user_id,revision) VALUES($1,9007199254751393)", [
        user,
      ]);
      await store.query(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<300)
        INSERT INTO computer_thread_changes(owner_user_id,revision) SELECT $1,9007199254740992+i FROM n`,
        [user],
      );
    }

    await expect(
      runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* pruneDatabase(owner);

              return yield* Effect.fail(new Error("interrupted"));
            }),
          );
        }),
      ),
    ).rejects.toThrow("interrupted");
    expect(await store.query("SELECT 1 FROM database_maintenance WHERE owner_user_id=$1", [owner])).toHaveLength(0);
    expect(
      (await Promise.all([runtime.runPromise(pruneDatabase(owner)), second.runPromise(pruneDatabase(owner))])).sort(
        (a, b) => a - b,
      ),
    ).toEqual([0, 256]);

    const summaries = await store.query<{ owner_user_id: string; n: number; first: string }>(
      "SELECT owner_user_id,count(*) AS n,CAST(min(revision) AS TEXT) AS first FROM computer_thread_changes GROUP BY owner_user_id",
    );

    expect(summaries.find((s) => s.owner_user_id === owner)).toEqual({
      owner_user_id: owner,
      n: 44,
      first: "9007199254741249",
    });
    expect(summaries.find((s) => s.owner_user_id === other)?.n).toBe(300);
  } finally {
    await runtime.dispose();
    await second.dispose();
  }
});

test("SQLite compacts old imported raw JSON at an exact int8 cursor, then finishes a deleted thread purge", async () => {
  const { runtime, owner, store } = await fresh();

  const project = crypto.randomUUID(),
    thread = crypto.randomUUID();

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'History','history')", [
      project,
      owner,
    ]);
    await store.query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,last_seq)
      VALUES($1,$1,$2,$3,'main','gateway','openai',9007199254740993)`,
      [thread, project, owner],
    );
    const text = "provider output".repeat(150);
    const structured = '{"id":9007199254740993,"scaled":1.2300,"text":' + JSON.stringify(text) + "}";
    const raw = '{ "untouched": 9007199254740995, "arguments": ' + structured + " }";
    const payload = JSON.stringify({ itemCompleted: { item: { toolCall: { inputJson: structured } } } });
    // The storage job may already have packed a payload while its short raw
    // value is still waiting for the transcript scan to identify duplicates.
    const chunk = "early delta ".repeat(30);
    const delta = JSON.stringify({ itemDelta: { chunk }, metadata: "m".repeat(1200) });
    await store.query(
      `INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,item_id,payload,payload_storage,payload_bytes,
        raw,occurred_at,recorded_at)
      VALUES($1,9007199254740992,$2,'worker','item_delta','early','{}',canopy_pack(CAST($3 AS BLOB)),
        octet_length($3),$4,$5,$5)`,
      [thread, crypto.randomUUID(), delta, JSON.stringify({ text: chunk }), old],
    );
    await store.query(
      `INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,item_id,payload,raw,occurred_at,recorded_at)
      VALUES($1,9007199254740993,$2,'worker','item_completed','item',$3,$4,$5,$5)`,
      [thread, crypto.randomUUID(), payload, raw, old],
    );
    const previous = "00000000-0000-4000-8000-000000000001";
    await store.query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,last_seq)
      VALUES($1,$1,$2,$3,'main','gateway','openai',1)`,
      [previous, project, owner],
    );
    await store.query(
      `INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at,recorded_at)
      VALUES($1,1,$2,'worker','notice','{}',$3,$3)`,
      [previous, crypto.randomUUID(), old],
    );
    await store.query("INSERT INTO thread_transcript_compaction(thread_id,scanned_seq,updated_at) VALUES($1,0,$2)", [
      previous,
      old,
    ]);
    await runtime.runPromise(pruneDatabase(owner));

    const compacted = await store.query<{
      cursor: string;
      refs: string | null;
      raw: string;
      restored: string;
      expected: string;
    }>(
      `SELECT
      CAST(scanned_seq AS text) AS cursor,raw_payload_refs AS refs,raw,thread_event_raw(raw,payload,raw_payload_refs) AS restored,canopy_pg_jsonb_text($2) AS expected
      FROM thread_events JOIN thread_transcript_compaction USING(thread_id) WHERE thread_id=$1 AND item_id='item'`,
      [thread, raw],
    );

    expect(compacted[0]?.cursor).toBe("9007199254740993");
    expect(compacted[0]?.raw).toContain('"arguments": null');
    expect(compacted[0]?.restored).toContain("1.2300");
    expect(compacted[0]?.restored).toContain("9007199254740993");
    expect(compacted[0]?.restored).toContain("9007199254740995");
    expect(compacted[0]?.restored).toBe(compacted[0]?.expected);

    await store.query("UPDATE thread_storage_compaction SET ready_at='' WHERE thread_id=$1", [thread]);
    expect(await runtime.runPromise(compactStorage(owner))).toBe(true);
    expect(
      await store.query(
        `SELECT s.raw AS restored FROM thread_event_sources s
      JOIN thread_events e USING(thread_id,seq) WHERE e.thread_id=$1 AND e.payload_storage IS NOT NULL
      AND e.raw_payload_refs IS NOT NULL ORDER BY e.seq`,
        [thread],
      ),
    ).toEqual([{ restored: '{"text": ' + JSON.stringify(chunk) + "}" }, { restored: compacted[0]?.expected }]);

    // The unvisited thread precedes an older checkpoint. The next batch resumes that checkpoint.
    const previousCursor = () =>
      store.query("SELECT scanned_seq FROM thread_transcript_compaction WHERE thread_id=$1", [previous]);

    expect(await previousCursor()).toEqual([{ scanned_seq: 0 }]);
    const recent = crypto.randomUUID();
    await store.query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,last_seq)
      VALUES($1,$1,$2,$3,'main','gateway','openai',2)`,
      [recent, project, owner],
    );
    // recorded_at can go backwards. A later old row is blocked by the first recent event.
    await store.query(
      `INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at,recorded_at)
      VALUES($1,1,$2,'worker','notice','{}',$4,strftime('%Y-%m-%dT%H:%M:%f000Z','now')),
            ($1,2,$3,'worker','notice','{}',$4,$4)`,
      [recent, crypto.randomUUID(), crypto.randomUUID(), old],
    );
    await store.query("INSERT INTO thread_transcript_compaction(thread_id,scanned_seq,updated_at) VALUES($1,0,$2)", [
      recent,
      "2000-01-01T00:00:00.000000Z",
    ]);

    await store.query("UPDATE database_maintenance SET next_run_at=$2 WHERE owner_user_id=$1", [owner, old]);
    await runtime.runPromise(pruneDatabase(owner));
    expect(await previousCursor()).toEqual([{ scanned_seq: 1 }]);
    await store.query("UPDATE threads SET deleted_at=$2 WHERE id=$1", [thread, old]);
    const changed: string[] = [];

    for (let i = 0; i < 20; i++) {
      await store.query("UPDATE database_maintenance SET next_run_at=$2 WHERE owner_user_id=$1", [owner, old]);
      await runtime.runPromise(
        pruneDatabase(owner, async (ids) => {
          changed.push(...ids);
        }),
      );

      if ((await store.query("SELECT 1 FROM threads WHERE id=$1 AND purge_completed_at IS NOT NULL", [thread])).length)
        break;
    }

    expect(changed).toEqual([thread]);
    expect(
      await store.query("SELECT 1 FROM threads WHERE id=$1 AND purge_completed_at IS NOT NULL", [thread]),
    ).toHaveLength(1);
    expect(await store.query("SELECT 1 FROM thread_events WHERE thread_id=$1", [thread])).toHaveLength(0);
  } finally {
    await runtime.dispose();
  }
});

test("revoked SQLite diagnostics grants are audited once and a stale writer cannot republish the peer overview", async () => {
  const { dir, runtime, owner, store } = await fresh();
  const computers = new ComputerStore(runtime, owner, Buffer.alloc(32));

  const core = new GatewayCore({
    runtime,
    instanceId: crypto.randomUUID(),
    userId: owner,
    role: "desktop",
    diagnosticsLogDirectory: join(dir, "logs"),
  });

  const network = new NetworkAccess({ role: "desktop", store: computers, host: "127.0.0.1" });
  const host = new LinkedComputers({ network, store: computers });
  core.computers = host;

  const peer = "b".repeat(64),
    relay = "a".repeat(64);

  try {
    await host.start();
    await store.query(
      "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint) VALUES($1,$2,'Relay','cert','fp')",
      [owner, relay],
    );
    await store.query(
      "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint,via_node_id,relay_role) VALUES($1,$2,'Peer','','',$3,'origin')",
      [owner, peer, relay],
    );

    const grant = (enabled: boolean) =>
      core.diagnostics.setGrant(
        create(ui.DiagnosticsGrantRequestSchema, { originComputerId: peer, permission: "diagnostics_read", enabled }),
      );

    expect((await grant(true)).grants).toHaveLength(1);
    expect((await grant(true)).grants).toHaveLength(1);
    expect((await grant(false)).grants).toHaveLength(0);
    expect((await grant(false)).grants).toHaveLength(0);

    const audit = await store.query<{ enabled: number }>(
      "SELECT details->>'enabled' AS enabled FROM audit_log WHERE actor_user_id=$1 AND action='diagnostics.grant' ORDER BY rowid",
      [owner],
    );

    expect(audit.map((e) => e.enabled)).toEqual([1, 0]);
    const received = BigInt(Date.now() - 120_000);

    const state = create(ui.DiagnosticsStateSchema, {
      schemaVersion: 1,
      peerOverviews: [{ computerId: peer, receivedAtMs: received, status: "online" }],
    });

    const minutes = [{ at: Math.floor(Number(received) / 60000) * 60000, processes: [] }];
    await store.write(minutes, state);
    expect((await store.state())?.peerOverviews[0]?.status).toBe("online");
    await core.diagnostics.peers.revoke(peer);
    await store.write(minutes, state);
    expect((await store.state())?.peerOverviews[0]?.status).toBe("not_permitted");
  } finally {
    await host.close();
    await network.close();
    await runtime.dispose();
  }
});

test("an active SQLite catch-up range pins the exact journal floor above 2^53 until the lease expires", async () => {
  const { runtime, owner, store } = await fresh();

  const thread = crypto.randomUUID(),
    project = crypto.randomUUID();

  const epoch = "80000000-0000-4000-8000-000000000001";
  const generation = crypto.randomUUID();

  const initial = 9007199254740993n;

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Range','range')", [
      project,
      owner,
    ]);
    await store.query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider)
    VALUES($1,$1,$2,$3,'main','gateway','openai')`,
      [thread, project, owner],
    );
    await store.query("INSERT INTO thread_replication_sources(thread_id) VALUES($1) ON CONFLICT DO NOTHING", [thread]);
    await store.query(
      `INSERT INTO thread_replication_clock(thread_id,owner_user_id,epoch,head_seq,replay_floor_seq)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(thread_id) DO UPDATE SET epoch=excluded.epoch,head_seq=excluded.head_seq,replay_floor_seq=excluded.replay_floor_seq`,
      [thread, owner, epoch, String(initial + 10003n), String(initial)],
    );

    for (let i = 1n; i <= 4n; i++)
      await store.query(
        `INSERT INTO thread_replication_journal(thread_id,epoch,seq,kind,entity_id,created_at)
    VALUES($1,$2,$3,'item',$3,$4)`,
        [thread, epoch, String(initial + i), old],
      );

    // Both sides of the retained epoch share one 256-row cleanup budget.
    const lower = "10000000-0000-4000-8000-000000000001";
    const upper = "f0000000-0000-4000-8000-000000000001";
    await store.query(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<257)
      INSERT INTO thread_replication_journal(thread_id,epoch,seq,kind,entity_id,created_at)
      SELECT $1,CASE WHEN i<=128 THEN $2 ELSE $3 END,i,'item',CAST(i AS TEXT),$4 FROM n`,
      [thread, lower, upper, old],
    );
    await store.query(
      `INSERT INTO thread_replication_snapshot_generations(thread_id,generation,epoch,head_seq,applied_seq,kind,lease_until)
    VALUES($1,$2,$3,$4,$5,'range','infinity')`,
      [thread, generation, epoch, String(initial + 10003n), String(initial + 1n)],
    );

    const stale = () =>
      store.query("SELECT 1 FROM thread_replication_journal WHERE thread_id=$1 AND epoch IN ($2,$3)", [
        thread,
        lower,
        upper,
      ]);

    const floor = async () =>
      (
        await store.query<{ floor: string }>(
          "SELECT CAST(replay_floor_seq AS TEXT) AS floor FROM thread_replication_clock WHERE thread_id=$1",
          [thread],
        )
      )[0]?.floor;

    await runtime.runPromise(pruneDatabase(owner));
    expect(await floor()).toBe(String(initial + 1n));
    expect(await stale()).toHaveLength(1);
    await store.query("UPDATE thread_replication_snapshot_generations SET lease_until=$2 WHERE generation=$1", [
      generation,
      old,
    ]);
    await store.query("UPDATE database_maintenance SET next_run_at=$2 WHERE owner_user_id=$1", [owner, old]);
    await runtime.runPromise(pruneDatabase(owner));
    expect(await floor()).toBe(String(initial + 3n));
    expect(await stale()).toHaveLength(0);
    expect(
      await store.query("SELECT 1 FROM thread_replication_snapshot_generations WHERE generation=$1", [generation]),
    ).toHaveLength(0);

    // At the replay limit, each obsolete epoch must qualify on its own.
    const retained = String(initial + 4n);

    for (const obsolete of [lower, upper]) {
      await store.query(
        `INSERT INTO thread_replication_journal(thread_id,epoch,seq,kind,entity_id,created_at)
         VALUES($1,$2,$3,'item',$3,$4)`,
        [thread, obsolete, retained, old],
      );
      await store.query("UPDATE database_maintenance SET next_run_at=$2 WHERE owner_user_id=$1", [owner, old]);
      await runtime.runPromise(pruneDatabase(owner));
      expect(await floor()).toBe(String(initial + 3n));
      expect(
        await store.query("SELECT epoch,CAST(seq AS TEXT) AS seq FROM thread_replication_journal WHERE thread_id=$1", [
          thread,
        ]),
      ).toEqual([{ epoch, seq: retained }]);
    }
  } finally {
    await runtime.dispose();
  }
});

test("SQLite indexes empty legacy seed payloads in batches before collecting unreferenced replication content", async () => {
  const { runtime, owner, store } = await fresh();
  const thread = crypto.randomUUID();
  const project = crypto.randomUUID();
  const sha = "a".repeat(64);

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Range','range')", [
      project,
      owner,
    ]);
    await store.query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider)
       VALUES($1,$1,$2,$3,'main','gateway','openai')`,
      [thread, project, owner],
    );
    await store.query("INSERT INTO thread_replication_sources(thread_id) VALUES($1) ON CONFLICT DO NOTHING", [thread]);
    await store.query(
      "INSERT INTO thread_replication_clock(thread_id,owner_user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [thread, owner],
    );
    await store.query(
      `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<129)
       INSERT INTO thread_replication_seed_entities(thread_id,kind,entity_id,payload)
       SELECT $1,'legacy_item',CAST(i AS TEXT),x'' FROM n`,
      [thread],
    );

    const progress = () =>
      store.query(
        `SELECT (SELECT count(*) FROM thread_replication_seed_entities WHERE thread_id=$1 AND content_indexed) AS indexed,
          (SELECT count(*) FROM thread_replication_content WHERE thread_id=$1) AS blobs`,
        [thread],
      );

    await runtime.runPromise(pruneDatabase(owner));
    expect(await progress()).toEqual([{ indexed: 64, blobs: 0 }]);
    await store.query(
      "INSERT INTO thread_replication_content(thread_id,sha256,data,last_referenced_at) VALUES($1,$2,x'01',$3)",
      [thread, sha, old],
    );
    await store.query("UPDATE database_maintenance SET next_run_at=$2 WHERE owner_user_id=$1", [owner, old]);
    await runtime.runPromise(pruneDatabase(owner));
    expect(await progress()).toEqual([{ indexed: 128, blobs: 1 }]);
    await store.query("UPDATE database_maintenance SET next_run_at=$2 WHERE owner_user_id=$1", [owner, old]);
    await runtime.runPromise(pruneDatabase(owner));
    expect(await progress()).toEqual([{ indexed: 129, blobs: 0 }]);
  } finally {
    await runtime.dispose();
  }
});

test("SQLite collects only expired uploads of this owner and keeps a shared blob until its last attachment expires", async () => {
  const { runtime, owner, store } = await fresh();
  const hash = "a".repeat(64);

  try {
    const foreign = await ensureDevUser(runtime, "other@example.test");
    await store.query("INSERT INTO blobs(sha256,size_bytes,data,created_at) VALUES($1,1,x'01',$2)", [hash, old]);

    for (const user of [owner, foreign]) {
      const worker = crypto.randomUUID();
      await store.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES($1,'Worker',$1,$2)", [
        worker,
        user,
      ]);
      await store.query(
        `INSERT INTO worker_preview_uploads(worker_id,journal_id,thread_scope,sha256,mime_type,data,expires_at)
        VALUES($1,'journal','',$2,'image/png',x'01',$3)`,
        [worker, hash, old],
      );
      await store.query(
        `INSERT INTO attachments(id,owner_user_id,sha256,name,mime_type,kind,size_bytes,created_at)
        VALUES($1,$2,$3,'sample','application/octet-stream','file',1,$4)`,
        [crypto.randomUUID(), user, hash, old],
      );
    }

    await runtime.runPromise(pruneDatabase(owner));
    expect(await store.query("SELECT owner_user_id FROM attachments")).toEqual([{ owner_user_id: foreign }]);
    expect(
      await store.query("SELECT w.owner_user_id FROM worker_preview_uploads u JOIN workers w ON w.id=u.worker_id"),
    ).toEqual([{ owner_user_id: foreign }]);
    expect(await store.query("SELECT hex(data) AS data FROM blobs WHERE sha256=$1", [hash])).toEqual([{ data: "01" }]);
    await runtime.runPromise(pruneDatabase(foreign));
    expect(await store.query("SELECT 1 FROM blobs WHERE sha256=$1", [hash])).toHaveLength(0);
  } finally {
    await runtime.dispose();
  }
});

test("maintenance rebuilds a closed SQLite hour before expiring its uncompacted minutes", async () => {
  const { runtime, owner, store } = await fresh();
  const first = Math.floor(Date.now() / 3600000) * 3600000 - 3 * 3600000;
  const atOld = new Date(first - 31 * 86400000);

  try {
    await store.initialize(create(ui.DiagnosticsStateSchema, { schemaVersion: 1 }));

    const payload = (calls: bigint) =>
      encodeRollup([
        create(ui.DiagnosticsProcessSchema, {
          processId: "gateway",
          series: [{ methodId: 1, started: calls, completed: calls }],
        }),
      ]);

    const insert = async (resolution: number, time: Date, value: bigint, compacted: boolean) =>
      store.query(
        `INSERT INTO diagnostics_rollups(owner_user_id,computer_id,resolution,bucket_start,payload,compacted)
      VALUES($1,'home',$2,$3,$4,$5)`,
        [owner, resolution, time, payload(value), compacted],
      );

    await insert(60, new Date(first), 8n, false);
    await insert(60, new Date(first + 60000), 3n, true);
    await insert(3600, new Date(first), 3n, true);
    await insert(3600, atOld, 99n, true);
    await runtime.runPromise(pruneDatabase(owner));
    expect(
      await store.query("SELECT resolution FROM diagnostics_rollups WHERE owner_user_id=$1 AND computer_id='home'", [
        owner,
      ]),
    ).toEqual([{ resolution: 3600 }]);
    const history = new DiagnosticsHistory(store, () => true);
    await history.load(Date.now());
    expect(history.values.get("gateway")?.series.get(1)?.completed).toBe(11n);
  } finally {
    await runtime.dispose();
  }
});

test("competing SQLite investigations create one ordinary thread, attachment and audit receipt", async () => {
  const { dir, runtime, owner, store } = await fresh();

  const core = new GatewayCore({
    runtime,
    instanceId: "diagnostics",
    userId: owner,
    diagnosticsLogDirectory: join(dir, "logs"),
  });

  try {
    const worker = await runtime.runPromise(
      GatewayStore.use((s) => s.addWorker({ name: "diagnostics-worker", ownerUserId: owner })),
    );

    await store.query("UPDATE workers SET capabilities=$2 WHERE id=$1", [
      worker.workerId,
      JSON.stringify({ attachmentsRoot: join(dir, "worker-files") }),
    ]);
    const project = await core.createProject("Investigations");

    const workspace = await runtime.runPromise(
      GatewayStore.use((s) =>
        s.createWorkspace({ projectId: project.id, workerId: worker.workerId, rootPath: dir, label: "local" }),
      ),
    );

    // New threads of this project default to a worktree. The investigation transaction must not wait on the
    // (offline) worker to create one.
    await core.worktrees.updateWorktreeSettings(
      create(ui.UpdateWorktreeSettingsRequestSchema, {
        projectId: project.id,
        settings: { defaultMode: ui.WorkspaceMode.NEW_WORKTREE },
      }),
    );

    const report = await core.diagnostics.actions.report(
      create(ui.DiagnosticsReportRequestSchema, { computerIds: ["local"], windowMinutes: 15, format: "json" }),
    );

    const request = create(ui.InvestigateDiagnosticsRequestSchema, {
      report,
      projectId: project.id,
      workspaceId: workspace.id,
      workerId: worker.workerId,
      provider: Provider.CODEX,
      clientRequestId: crypto.randomUUID(),
    });

    const [a, b] = await Promise.all([
      core.diagnostics.actions.investigation(request),
      core.diagnostics.actions.investigation(request),
    ]);

    expect(a.threadId).toBe(b.threadId);
    expect(await store.query("SELECT worktree_id, cwd FROM threads WHERE id=$1", [a.threadId])).toEqual([
      { worktree_id: null, cwd: dir },
    ]);
    expect(
      await store.query("SELECT thread_id FROM diagnostics_investigations WHERE owner_user_id=$1 AND request_id=$2", [
        owner,
        request.clientRequestId,
      ]),
    ).toEqual([{ thread_id: a.threadId }]);
    expect(await store.query("SELECT name FROM attachments WHERE thread_id=$1", [a.threadId])).toEqual([
      { name: "diagnostics-report.json" },
    ]);
    expect(
      await store.query(
        "SELECT details->>'bytes' AS bytes FROM audit_log WHERE actor_user_id=$1 AND target_id=$2 AND action='diagnostics.attach'",
        [owner, a.threadId],
      ),
    ).toEqual([{ bytes: Buffer.byteLength(report.text) }]);
  } finally {
    await core.diagnostics.stop();
    await runtime.dispose();
  }
}, 15000);

test("gateway diagnostics sample simultaneous SQLite leases and count overdue worker reads", async () => {
  const { runtime } = await fresh();
  const collector = new RpcCollector([], { utc: () => 0, monotonic: () => 0 });
  const process = new ProcessDiagnostics(collector, runtime);

  try {
    await runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        Effect.gen(function* () {
          const reading = yield* Deferred.make<void>();
          const writing = yield* Deferred.make<void>();
          const finish = yield* Deferred.make<void>();

          const writer = yield* Effect.forkChild(
            sql.withTransaction(Effect.andThen(Deferred.succeed(writing, undefined), Deferred.await(finish))),
          );

          yield* Deferred.await(writing);

          const reader = yield* Effect.forkChild(
            sql`SELECT 1`.stream.pipe(
              Stream.runForEach(() => Effect.andThen(Deferred.succeed(reading, undefined), Deferred.await(finish))),
            ),
          );

          yield* Deferred.await(reading);

          const overBudget = yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<500000)
            SELECT sum(i) FROM n`.pipe(withSqliteReadOffload(2), Effect.flip);

          expect(overBudget.reason._tag).toBe("StatementTimeoutError");
          const snapshotOpen = yield* Deferred.make<void>();

          const snapshot = yield* Effect.forkChild(
            withReadSnapshot(
              sql,
              Effect.andThen(
                sql`SELECT 1`,
                Effect.andThen(Deferred.succeed(snapshotOpen, undefined), Deferred.await(finish)),
              ),
            ),
          );

          yield* Deferred.await(snapshotOpen);
          const waiter = yield* Effect.forkChild(sql.withTransaction(sql`SELECT 1`), { startImmediately: true });
          process.sample();
          const rows = collector.rollup(0)?.measures;
          const last = (id: number) => rows?.find((row) => row.metricId === id)?.last;
          expect([last(7), last(8), last(9)]).toEqual([1, 3, 6]);
          expect([last(46), last(47), last(48)]).toEqual([0, 1, 4]);
          expect([last(49), last(50), last(51)]).toEqual([1, 1, 1]);
          expect([last(53), last(54), last(55)]).toEqual([0, 1, 1]);
          expect(rows?.find((row) => row.metricId === 56)?.events).toBe(1n);
          yield* Deferred.succeed(finish, undefined);
          yield* Fiber.join(snapshot);
          yield* Fiber.join(writer);
          yield* Fiber.join(reader);
          yield* Fiber.join(waiter);
          process.sample();
          expect(
            collector
              .rollup(0)
              ?.measures.filter((row) => [7, 8, 46, 47, 49, 50, 53, 54].includes(row.metricId))
              .map((row) => row.last),
          ).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
        }),
      ),
    );
  } finally {
    process.stop();
    await runtime.dispose();
  }
});
