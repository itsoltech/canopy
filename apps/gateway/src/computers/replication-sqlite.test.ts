import { create, toBinary } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { computerLink as link, ui } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { skillDigest } from "@canopy/domain/skill-artifact";
import { tempDir } from "@canopy/testing";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { join } from "node:path";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { ConfigSync } from "../config-sync/engine.ts";
import { localBlob } from "../config-sync/environment-blobs.ts";
import { configNotices, manageConfigNotice } from "../config-sync/notices.ts";
import { configLock, emptyRecord } from "../config-sync/persistence.ts";
import { saveRecords } from "../config-sync/record-batches.ts";
import { watchConfig } from "../config-sync/stream.ts";
import { pruneThreadReplication } from "../maintenance/thread-replication.ts";
import { gatewayServices } from "../runtime.ts";
import {
  freezeTransfer,
  reserveTargetWorktree,
  transferProgress,
  preparedTransfer,
  unfinishedTransfers,
  commitTransfer,
  abortTransfer,
} from "../thread-transfers/store.ts";
import { CopyJobStore } from "../workspace-copy/jobs-store.ts";
import { commitMirrorUpdate, registerMirrorGeneration, type State } from "./mirror-persistence.ts";
import { prepareRangeClock } from "./range-clock.ts";
import { readRangeContent } from "./range-content-read.ts";
import { readRangeDiagnostics } from "./range-diagnostics.ts";
import { retainCurrentContent } from "./range-leases.ts";
import { readRangeMirror } from "./range-read.ts";
import { readThreadRange } from "./range-source.ts";
import { ThreadRangeStore } from "./range-store.ts";
import { ComputerStore } from "./store.ts";
import { usageCursor, saveUsagePage } from "./usage-store.ts";

const key = Buffer.alloc(32);

function database() {
  const file = join(tempDir("canopy-replication-"), "gateway.sqlite");
  using db = new Database(file, { create: true });
  createSqliteSchema(db);
  const owner = crypto.randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?, 'owner@example.test','Owner','user')").run(owner);

  return {
    owner,
    open() {
      const runtime = ManagedRuntime.make(gatewayServices(key).pipe(Layer.provideMerge(sqliteLayer(file))));

      return new ComputerStore(runtime, owner, key);
    },
  };
}

test("replicated SQLite cursors survive restart and reject a superseded subscription or expired staging lease", async () => {
  const fixture = database();
  let store = fixture.open();
  const node = "remote";
  const epoch = crypto.randomUUID();
  const thread = crypto.randomUUID();
  const base = 9007199254740993n;

  try {
    await store.query(
      "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint) VALUES($1,$2,'Remote','cert','fp')",
      [fixture.owner, node],
    );
    let ranges = new ThreadRangeStore(store);
    const previous = await ranges.begin(node);
    await store.query(
      `INSERT INTO thread_range_state(owner_user_id,origin_node_id,thread_id,epoch,visible_epoch,applied_seq,head_seq,visible_applied_seq,subscription_id)
      VALUES($1,$2,$3,$4,$4,$5,$5,$5,$6)`,
      [fixture.owner, node, thread, epoch, base, previous],
    );

    const batch = create(ui.ThreadSyncBatchSchema, {
      threadId: thread,
      epoch,
      baseSeq: base,
      appliedSeq: base + 1n,
      headSeq: base + 1n,
      caughtUp: true,
      records: [
        {
          seq: base + 1n,
          key: "thread:" + thread,
          position: base + 1n,
          value: { case: "thread", value: { id: thread, title: "Durable title" } },
        },
      ],
    });

    expect((await ranges.apply(node, previous, batch)).appliedSeq).toBe(base + 1n);
    await store.runtime.dispose();
    store = fixture.open();
    ranges = new ThreadRangeStore(store);
    expect((await ranges.cursors(node))[0]?.appliedSeq).toBe(base + 1n);

    const diagnostics = await readRangeDiagnostics(
      store.runtime,
      fixture.owner,
      create(ui.ThreadSyncDiagnosticsRequestSchema),
      [node],
    );

    expect(diagnostics.entries[0]?.appliedSeq).toBe(base + 1n);
    expect(diagnostics.computers[0]?.upToDateThreads).toBe(1);
    const max = (1n << 63n) - 1n;

    for (let i = 0; i < 2; i++) {
      await store.query(
        `INSERT INTO thread_range_state(owner_user_id,origin_node_id,thread_id,epoch,visible_epoch,applied_seq,head_seq,visible_applied_seq,subscription_id)
        VALUES($1,$2,$3,$4,$4,0,$5,0,$6)`,
        [fixture.owner, node, crypto.randomUUID(), epoch, max, previous],
      );
    }

    const lag = await readRangeDiagnostics(
      store.runtime,
      fixture.owner,
      create(ui.ThreadSyncDiagnosticsRequestSchema, { summaryOnly: true }),
      [node],
    );

    expect(lag.remaining).toBe(max * 2n);
    const current = await ranges.begin(node);
    await expect(ranges.apply(node, previous, batch)).rejects.toThrow("superseded");
    expect((await ranges.apply(node, current, batch)).appliedSeq).toBe(base + 1n);
    await ranges.removeThread(node, previous, thread);
    expect((await readRangeMirror(store, node, thread))?.snapshot.thread?.title).toBe("Durable title");

    const [state] = await store.query<State>(
      "SELECT * FROM computer_mirror_state WHERE owner_user_id=$1 AND origin_node_id=$2",
      [fixture.owner, node],
    );

    const generation = crypto.randomUUID();
    expect(await store.runtime.runPromise(registerMirrorGeneration(fixture.owner, node, generation, state!))).toBe(
      true,
    );
    await store.query(
      "UPDATE computer_mirror_generations SET lease_until='2000-01-01T00:00:00.000000Z' WHERE generation=$1",
      [generation],
    );
    expect(
      await commitMirrorUpdate(
        store.runtime,
        fixture.owner,
        node,
        generation,
        state!,
        create(link.MirrorUpdateSchema, { commit: true, cursor: "expired" }),
        null,
      ),
    ).toBe(false);
    expect(
      (await store.query<State>("SELECT cursor FROM computer_mirror_state WHERE owner_user_id=$1", [fixture.owner]))[0]
        ?.cursor,
    ).toBe(state!.cursor);
  } finally {
    await store.runtime.dispose();
  }
});

test("configuration pages preserve bigint revision ordering and decoded field values through SQLite restart", async () => {
  const fixture = database();
  let store = fixture.open();
  const base = 9007199254740993n;

  try {
    const epoch = await store.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const clock = yield* configLock(sql, fixture.owner);
            yield* sql`UPDATE config_clock SET revision=${base} WHERE owner_user_id=${fixture.owner}`;

            const rows = Array.from({ length: 101 }, (_, index) => ({
              ...emptyRecord("sample", String(index)),
              fields: { sample: { value: [index], hlc: "1.0.node", prev: "" } },
            }));

            yield* saveRecords(sql, fixture.owner, rows, "1.0.node");

            return clock.epoch;
          }),
        ),
      ),
    );

    await store.runtime.dispose();
    store = fixture.open();

    const watch = watchConfig(
      new ConfigSync(store, {}, () => "local"),
      epoch + ":" + base,
      new AbortController().signal,
      () => true,
    );

    try {
      await watch.next();
      const page = (await watch.next()).value;
      expect(page?.checkpoint).toBe(epoch + ":" + (base + 100n));
      expect(page?.items.at(-1)?.fields["sample"]?.valueJson).toBe("[99]");
      const tail = (await watch.next()).value;
      expect(tail?.checkpoint).toBe(epoch + ":" + (base + 101n));
      expect(tail?.items.map((i) => i.globalId)).toEqual(["100"]);
    } finally {
      await watch.return();
    }
  } finally {
    await store.runtime.dispose();
  }
});

test("sealed SQLite records renew durable content leases without reviving stale pointers", async () => {
  const fixture = database();
  let store = fixture.open();

  const thread = crypto.randomUUID(),
    project = crypto.randomUUID(),
    generation = crypto.randomUUID();

  const bytes = Buffer.from("Persisted range data");
  const hash = skillDigest(bytes);
  const base = 9007199254740993n;

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Range','range')", [
      project,
      fixture.owner,
    ]);
    await store.query(
      "INSERT INTO threads(id,project_id,owner_user_id,root_thread_id,kind,runtime,provider) VALUES($1,$2,$3,$1,'main','gateway','openai')",
      [thread, project, fixture.owner],
    );

    const clock = await store.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql.withTransaction(prepareRangeClock(sql, store, thread.toUpperCase()))),
    );

    await store.query("INSERT INTO thread_replication_content(thread_id,sha256,data) VALUES($1,$2,$3)", [
      thread,
      hash,
      bytes,
    ]);

    const record = create(ui.ThreadSyncRecordSchema, {
      key: "item:revision",
      seq: base + 1n,
      content: { sha256: hash, sizeBytes: BigInt(bytes.length) },
    });

    const old = create(ui.ThreadSyncRecordSchema, { key: record.key, seq: base, removed: true });
    await store.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE thread_replication_clock SET head_seq=${record.seq},replay_floor_seq=${base} WHERE thread_id=${thread}`;
            yield* sql`INSERT INTO thread_replication_journal(thread_id,epoch,seq,kind,entity_id,payload) VALUES(${thread},${clock.epoch},${record.seq},'item','revision',${toBinary(ui.ThreadSyncRecordSchema, record)})`;
            yield* retainCurrentContent(sql, thread, [record]);
            yield* retainCurrentContent(sql, thread, [old]);
          }),
        ),
      ),
    );
    const cursor = create(ui.ThreadSyncCursorSchema, { threadId: thread, epoch: clock.epoch, appliedSeq: base });

    const replay = await readThreadRange(store, cursor, record.seq, generation, {
      epoch: clock.epoch,
      seq: record.seq,
    });

    expect(replay.records.map((r) => [r.seq, r.content?.sha256])).toEqual([[base + 1n, hash]]);
    await store.runtime.dispose();
    store = fixture.open();

    const [lease] = await store.query<{ hash: string; generation: string; seq: string }>(
      `SELECT l.sha256 AS hash,l.generation,CAST(c.seq AS TEXT) AS seq
      FROM thread_replication_content_leases l JOIN thread_replication_entity_content c USING(thread_id,sha256)
      WHERE l.thread_id=$1 AND julianday(l.lease_until)>julianday('now')`,
      [thread],
    );

    expect(lease).toEqual({ hash, generation, seq: String(base + 1n) });

    const request = create(ui.ThreadSyncContentRequestSchema, {
      threadId: thread,
      sha256: hash,
      offset: 10n,
      length: 5,
    });

    expect(Buffer.from((await readRangeContent(store.runtime, fixture.owner, request)).data).toString()).toBe("range");
    await expect(readRangeContent(store.runtime, crypto.randomUUID(), request)).rejects.toThrow("not found");
  } finally {
    await store.runtime.dispose();
  }
});

test("SQLite sealed replay stops at the original byte budget before decoding a damaged later record", async () => {
  const fixture = database();
  let store = fixture.open();
  const thread = crypto.randomUUID();
  const project = crypto.randomUUID();
  const text = "a".repeat(19000);

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Range','range')", [
      project,
      fixture.owner,
    ]);
    await store.query(
      `INSERT INTO threads(id,project_id,owner_user_id,root_thread_id,kind,runtime,provider,status_detail)
        VALUES($1,$2,$3,$1,'main','gateway','openai',$4)`,
      [thread, project, fixture.owner, "detail".repeat(5000)],
    );

    for (let i = 1; i <= 4; i++) {
      const itemId = "reply-" + i;
      await store.query(
        `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
          VALUES($1,$2,'agent_message','completed',$3,$4,$4)`,
        [thread, itemId, JSON.stringify({ itemId, agentMessage: { text } }), i],
      );
    }

    const initial = await readThreadRange(store, create(ui.ThreadSyncCursorSchema, { threadId: thread }));
    expect(initial.records.map((r) => r.key)).toEqual([
      "thread:" + thread,
      "item:reply-1",
      "item:reply-2",
      "item:reply-3",
    ]);
    expect(
      await store.query(
        `SELECT count(*) AS n FROM thread_replication_journal WHERE thread_id=$1 AND kind='item'
           AND original_bytes>19000 AND length(payload)<original_bytes`,
        [thread],
      ),
    ).toEqual([{ n: 4 }]);

    const header = initial.records[0]!.content!;

    expect(
      await store.query(
        `SELECT canopy_sha256(canopy_unpack(data,original_bytes)) AS digest,original_bytes
         FROM thread_replication_content WHERE thread_id=$1 AND sha256=$2 AND length(data)<original_bytes`,
        [thread, header.sha256],
      ),
    ).toEqual([{ digest: header.sha256, original_bytes: Number(header.sizeBytes) }]);

    await store.query(
      "UPDATE thread_replication_journal SET payload=zeroblob(19000),original_bytes=NULL WHERE thread_id=$1 AND seq=$2",
      [thread, initial.headSeq],
    );
    await store.runtime.dispose();
    store = fixture.open();
    const cursor = create(ui.ThreadSyncCursorSchema, { threadId: thread, epoch: initial.epoch });
    const head = { epoch: initial.epoch, seq: initial.headSeq };
    const replay = await readThreadRange(store, cursor, 0n, "", head);
    expect(toBinary(ui.ThreadSyncBatchSchema, replay)).toEqual(toBinary(ui.ThreadSyncBatchSchema, initial));
    cursor.appliedSeq = replay.appliedSeq;
    await expect(readThreadRange(store, cursor, 0n, "", head)).rejects.toThrow("could not be decoded");
  } finally {
    await store.runtime.dispose();
  }
});

test("config blob serving preserves the bytes of a PostgreSQL-hashed nested artifact", async () => {
  const fixture = database();
  const store = fixture.open();

  try {
    const artifact = '{"files":[{"bytes":"YQ==","path":"a,b:c"}],"id":"test"}';
    // JSONB sorts object keys by length and then by bytes, including inside arrays.
    const normalized = '{"id": "test", "files": [{"path": "a,b:c", "bytes": "YQ=="}]}';
    const hash = skillDigest(Buffer.from(normalized));
    await store.query("INSERT INTO agent_plugin_versions(owner_user_id,plugin_id,version,plugin) VALUES($1,$2,1,$3)", [
      fixture.owner,
      crypto.randomUUID(),
      '{"assignment":{"artifact":' + artifact + "}}",
    ]);

    const fetch = (owner: string) =>
      store.runtime.runPromise(SqlClient.SqlClient.use((sql) => localBlob(sql, owner, hash)));

    expect(Buffer.from((await fetch(fixture.owner))!).toString()).toBe(normalized);
    expect(await fetch(crypto.randomUUID())).toBeUndefined();
  } finally {
    await store.runtime.dispose();
  }
});

test("config reception commits each checkpoint with its items and refuses a revoked peer after restart", async () => {
  const fixture = database();
  let store = fixture.open();

  const peer = "1".repeat(64),
    self = "2".repeat(64);

  try {
    await store.query(
      "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint,share_config,peer_share_config) VALUES($1,$2,'Remote','cert','fp',true,true)",
      [fixture.owner, peer],
    );

    const update = create(link.ConfigUpdateSchema, {
      checkpoint: "peer:1",
      items: [
        {
          kind: "custom",
          globalId: "new",
          schemaVersion: 2,
          fields: { name: { valueJson: '"value"', hlc: "1.0." + peer } },
        },
      ],
    });

    const sync = () => new ConfigSync(store, {}, () => self);
    await sync().receive(peer, update, () => true);
    await store.runtime.dispose();
    store = fixture.open();
    await sync().receive(peer, update, () => true);
    expect(
      await store.query("SELECT revision,fields->'name'->>'value' AS value FROM config_items WHERE owner_user_id=$1", [
        fixture.owner,
      ]),
    ).toEqual([{ revision: 1, value: "value" }]);

    const rejected = create(link.ConfigUpdateSchema, {
      checkpoint: "peer:2",
      items: [
        {
          kind: "custom",
          globalId: "rolled-back",
          schemaVersion: 2,
          fields: { test: { valueJson: "true", hlc: "2.0." + peer } },
        },
        { kind: "settings", globalId: "invalid", schemaVersion: 1 },
      ],
    });

    await expect(sync().receive(peer, rejected, () => true)).rejects.toThrow("Invalid account configuration");
    await store.query("UPDATE computer_peers SET peer_share_config=false WHERE owner_user_id=$1 AND node_id=$2", [
      fixture.owner,
      peer,
    ]);
    await expect(
      sync().receive(peer, create(link.ConfigUpdateSchema, { checkpoint: "peer:3" }), () => true),
    ).rejects.toThrow("sharing is off");
    expect(
      await store.query("SELECT cursor FROM config_peer_cursors WHERE owner_user_id=$1 AND node_id=$2", [
        fixture.owner,
        peer,
      ]),
    ).toEqual([{ cursor: "peer:1" }]);
    expect(await store.query("SELECT global_id FROM config_items WHERE owner_user_id=$1", [fixture.owner])).toEqual([
      { global_id: "new" },
    ]);
  } finally {
    await store.runtime.dispose();
  }
});

test("a prepared SQLite transfer resumes with its original worktree reservation and cuts over only once", async () => {
  const fixture = database();
  let store = fixture.open();

  const project = crypto.randomUUID(),
    thread = crypto.randomUUID(),
    source = crypto.randomUUID(),
    target = crypto.randomUUID();

  const workspace = crypto.randomUUID(),
    destination = crypto.randomUUID(),
    id = crypto.randomUUID();

  const worktree = { id: crypto.randomUUID(), commandId: crypto.randomUUID(), branch: "move", head: "abc" };
  const base = 9007199254740993n;

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Move','move')", [
      project,
      fixture.owner,
    ]);

    for (const [worker, ws] of [
      [source, workspace],
      [target, destination],
    ]) {
      await store.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES($1,$2,$1,$1)", [
        worker,
        fixture.owner,
      ]);
      await store.query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES($1,$2,$3,'/src')", [
        ws,
        project,
        worker,
      ]);
    }

    await store.query(
      "INSERT INTO threads(id,project_id,owner_user_id,root_thread_id,kind,runtime,provider,worker_id,workspace_id,cwd,provider_thread_id,last_seq) VALUES($1,$2,$3,$1,'main','worker','codex',$4,$5,'/src','session',$6)",
      [thread, project, fixture.owner, source, workspace, base],
    );
    await store.runtime.runPromise(
      freezeTransfer({
        owner_user_id: fixture.owner,
        id,
        thread_id: thread,
        family: [thread],
        source_worker_id: source,
        target_worker_id: target,
        source_workspace_id: workspace,
        target_workspace_id: destination,
        source_cwd: "/src",
        source_worktree_id: null,
        sessions: [
          {
            threadId: thread,
            provider: "codex",
            providerThreadId: "session",
            sourceProfileId: "",
            targetProfileId: "",
          },
        ],
        local_files: ["local.txt"],
        expected_head: "abc",
        branch: "move",
      }),
    );
    await store.runtime.runPromise(reserveTargetWorktree(id, worktree));
    await store.runtime.runPromise(transferProgress(id, { bytes: base }));
    await store.query(
      "INSERT INTO worktrees(id,owner_user_id,project_id,workspace_id,worker_id,repo_root,path,branch) VALUES($1,$2,$3,$4,$5,'/src','/dst','move')",
      [worktree.id, fixture.owner, project, destination, target],
    );
    await store.runtime.runPromise(preparedTransfer(id, { cwd: "/dst", worktreeId: worktree.id }));
    await store.runtime.dispose();
    store = fixture.open();
    const [recovered] = await store.runtime.runPromise(unfinishedTransfers(fixture.owner));
    expect(recovered).toMatchObject({
      state: "prepared",
      family: [thread],
      worktree_attempts: [worktree],
      bytes: base.toString(),
    });
    const events = await store.runtime.runPromise(commitTransfer(recovered!, { from: "Source", to: "Target" }));
    expect(events.map((e) => e.seq)).toEqual([base + 1n]);
    expect(await store.runtime.runPromise(abortTransfer(recovered!, "stale worker"))).toBe(false);
    expect(
      await store.query("SELECT worker_id,workspace_id,transfer_pending_id FROM threads WHERE id=$1", [thread]),
    ).toEqual([{ worker_id: target, workspace_id: destination, transfer_pending_id: null }]);
    expect(
      await store.query("SELECT CAST(seq AS TEXT) AS seq FROM thread_events WHERE thread_id=$1", [thread]),
    ).toEqual([{ seq: String(base + 1n) }]);
  } finally {
    await store.runtime.dispose();
  }
});

test("a restarted SQLite copy job retains exact progress and ignores another owner's transitions", async () => {
  const fixture = database();
  let store = fixture.open();

  const jobs = (owner: string) =>
    new CopyJobStore(
      (fn) => store.runtime.runPromise(SqlClient.SqlClient.use(fn)),
      () => owner,
    );

  const own = jobs(fixture.owner),
    other = jobs(crypto.randomUUID()),
    id = crypto.randomUUID(),
    bytes = 9007199254740993n;

  try {
    await own.insert({
      id,
      sourceRef: "s",
      targetRef: "t",
      projectRef: "p",
      parentPath: "/tmp",
      name: "copy",
      targetName: "copy",
      ignoredHashes: ["abc"],
      secretHashes: [],
    });
    expect(await own.status(id, "copying", { from: ["queued"] })).toBe(true);
    await own.progress(id, { bytes, totalBytes: bytes + 10n, files: 1, totalFiles: 3, skipped: 0 });
    await store.runtime.dispose();
    store = fixture.open();
    expect(await other.status(id, "cancelled")).toBe(false);
    expect(await other.open()).toEqual([]);
    expect(await own.open()).toMatchObject([
      { id, bytes, total_bytes: bytes + 10n, ignored_hashes: ["abc"], status: "copying" },
    ]);
  } finally {
    await store.runtime.dispose();
  }
});

test("linked usage replays preserve the checkpoint and stop after unlink on SQLite", async () => {
  const fixture = database();
  let store = fixture.open();

  const base = 9007199254740993n,
    node = "3".repeat(64),
    timestamp = timestampFromDate(new Date("2025-03-01T10:00:00Z"));

  const page = create(link.UsageBucketsResponseSchema, {
    trackingSince: timestamp,
    nextRevision: base,
    buckets: [{ revision: base, bucketStart: timestamp, model: "test", provider: "codex", totals: {} }],
  });

  try {
    await store.query(
      "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint) VALUES($1,$2,'Usage','cert','fp')",
      [fixture.owner, node],
    );
    await saveUsagePage(store, node, 0n, page, 100);
    await store.runtime.dispose();
    store = fixture.open();
    await saveUsagePage(store, node, 0n, page, 100);
    expect(await usageCursor(store, node)).toBe(base);
    expect(
      await store.query(
        "SELECT CAST(revision AS TEXT) AS revision,bucket_start,payload->>'computerId' AS computer FROM remote_usage_buckets WHERE owner_user_id=$1",
        [fixture.owner],
      ),
    ).toEqual([{ revision: String(base), bucket_start: "2025-03-01T10:00:00.000000Z", computer: node }]);
    await store.query("DELETE FROM computer_peers WHERE owner_user_id=$1 AND node_id=$2", [fixture.owner, node]);
    await expect(saveUsagePage(store, node, 0n, page, 100)).rejects.toThrow("no longer linked");
    expect(await usageCursor(store, node)).toBe(0n);
  } finally {
    await store.runtime.dispose();
  }
});

test("moved legacy history seeds a bounded public record and preserves its full content hash", async () => {
  const fixture = database(),
    store = fixture.open(),
    project = crypto.randomUUID(),
    thread = crypto.randomUUID();

  const message = "α".repeat(2048) + Array.from({ length: 40000 }, (_, i) => "α" + i).join("");
  const notice = create(ui.ThreadNoticeSchema, { seq: 9007199254740993n, notice: { message } });
  const snapshot = create(ui.ThreadSnapshotSchema, { notices: [notice] });
  const payload = toBinary(ui.ThreadNoticeSchema, notice);

  try {
    await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Range','range')", [
      project,
      fixture.owner,
    ]);
    await store.query(
      "INSERT INTO threads(id,project_id,owner_user_id,root_thread_id,kind,runtime,provider) VALUES($1,$2,$3,$1,'main','gateway','openai')",
      [thread, project, fixture.owner],
    );
    await store.query(
      "INSERT INTO computer_moved_threads(thread_id,from_node_id,history,ordinal_turn_id) VALUES($1,'remote',$2,$3)",
      [thread, toBinary(ui.ThreadSnapshotSchema, snapshot), crypto.randomUUID()],
    );
    await store.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql.withTransaction(prepareRangeClock(sql, store, thread))),
    );
    expect(
      await store.query(
        "SELECT kind,entity_id,CAST(position AS TEXT) AS seq,content_sha256,octet_length(payload)<24576 AS bounded FROM thread_replication_seed_entities WHERE thread_id=$1",
        [thread],
      ),
    ).toEqual([
      {
        kind: "legacy_notice",
        entity_id: String(notice.seq),
        seq: String(notice.seq),
        content_sha256: skillDigest(payload),
        bounded: 1,
      },
    ]);
    expect(
      await store.query(
        "SELECT original_bytes,length(data)<original_bytes AS compressed FROM thread_replication_content WHERE thread_id=$1 AND sha256=$2",
        [thread, skillDigest(payload)],
      ),
    ).toEqual([{ original_bytes: payload.length, compressed: 1 }]);
    const batch = await readThreadRange(store, create(ui.ThreadSyncCursorSchema, { threadId: thread.toUpperCase() }));
    expect(batch.records.find((r) => r.key === "thread:" + thread)?.value.case).toBe("thread");
    const moved = batch.records.find((r) => r.value.case === "notice");
    expect(moved?.position).toBe(notice.seq);
    expect(moved?.content?.sha256).toBe(skillDigest(payload));

    const read = (offset: number) =>
      readRangeContent(
        store.runtime,
        fixture.owner,
        create(ui.ThreadSyncContentRequestSchema, {
          threadId: thread,
          sha256: moved!.content!.sha256,
          offset: BigInt(offset),
          length: 100000,
        }),
      );

    for (let offset = 0; offset < payload.length; offset += 48 * 1024) {
      const chunk = await read(offset);
      expect(chunk.offset).toBe(BigInt(offset));
      expect(chunk.sizeBytes).toBe(BigInt(payload.length));
      expect(Buffer.from(chunk.data).equals(payload.subarray(offset, offset + 48 * 1024))).toBe(true);
    }

    expect((await read(payload.length)).data).toHaveLength(0);
    await expect(read(payload.length + 1)).rejects.toThrow("offset is out of range");

    // Rebuild a pre-index reference from the sealed journal while its bytes are packed.
    await store.query(
      `UPDATE thread_replication_journal SET content_indexed=false,content_sha256=NULL
        WHERE thread_id=$1 AND seq=$2 AND original_bytes IS NOT NULL`,
      [thread, moved!.seq],
    );
    await store.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql.withTransaction(pruneThreadReplication(sql, fixture.owner))),
    );
    expect(
      await store.query(
        "SELECT content_sha256 FROM thread_replication_journal WHERE thread_id=$1 AND seq=$2 AND original_bytes IS NOT NULL",
        [thread, moved!.seq],
      ),
    ).toEqual([{ content_sha256: skillDigest(payload) }]);
    expect(
      (
        await store.query<{ n: number }>(
          "SELECT count(*) AS n FROM thread_replication_journal WHERE thread_id=$1 AND payload IS NULL",
          [thread],
        )
      )[0]?.n,
    ).toBe(0);
  } finally {
    await store.runtime.dispose();
  }
});

test("configuration history on SQLite returns structured lost values and survives notice dismissal", async () => {
  const fixture = database();
  let store = fixture.open();

  const peer = "1".repeat(64),
    id = crypto.randomUUID();

  const sync = () => new ConfigSync(store, {}, () => peer);

  try {
    await store.query(
      "INSERT INTO config_history(id,owner_user_id,kind,global_id,field,value,hlc,node_id,notice_node_id) VALUES($1,$2,'proxy','p','label',$3,$4,$5,$5)",
      [id, fixture.owner, JSON.stringify({ name: "Prior" }), "1.0." + peer, peer],
    );
    expect(await configNotices(sync())).toMatchObject([
      { id, field: "label", value: '{"name":"Prior"}', ownValue: true },
    ]);
    await manageConfigNotice(sync(), id, "dismiss");
    await store.runtime.dispose();
    store = fixture.open();
    expect(await configNotices(sync())).toEqual([]);
  } finally {
    await store.runtime.dispose();
  }
});
