import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient, Statement } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { GatewayStore, toUiTurn } from "./store.ts";
import { storeHooksLayer } from "../store-hooks.ts";
import { compactStorage } from "../maintenance/storage-compaction.ts";
import { snapshotItems } from "./thread-snapshot-items.ts";
import { forkHistoryContext, providerHistoryContext, readProviderHistory } from "./provider-history.ts";

test("SQLite fork snapshots and provider history honor the frozen cutoff, rewind and exact projection bytes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-fork-history-"));
  const file = join(dir, "gateway.sqlite");

  const runtime = ManagedRuntime.make(
    GatewayStore.layer(Buffer.alloc(32)).pipe(Layer.provide(storeHooksLayer), Layer.provideMerge(sqliteLayer(file))),
  );

  const owner = Bun.randomUUIDv7(),
    project = Bun.randomUUIDv7(),
    source = Bun.randomUUIDv7(),
    fork = Bun.randomUUIDv7();

  const turn = Bun.randomUUIDv7(),
    later = Bun.randomUUIDv7(),
    rewind = Bun.randomUUIDv7();

  const text = "Source reply ".repeat(2300);
  const bytes = Buffer.from(`{"itemId": "reply", "agentMessage": {"text": ${JSON.stringify(text)}}}`);

  try {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@test','Owner','user')").run(owner);
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','project')").run(project, owner);

    const newThread =
      db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,title,last_seq,fork_source_thread_id,fork_after_turn_id)
      VALUES(?,?,?,?,'main','gateway','anthropic','idle','Thread',9007199254740995,?,?)`);

    newThread.run(source, source, project, owner, null, null);

    const newTurn =
      db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,input,first_seq,last_seq,status,author_user_id)
      VALUES(?,?,?,'user','{"text":"Request"}',?,?,'completed',?)`);

    newTurn.run(turn, source, 1, 9007199254740992n, 9007199254740993n, owner);
    newTurn.run(later, source, 2, 9007199254740994n, 9007199254740995n, owner);

    const newItem = db.query(`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES(?,?,?,'agent_message','completed',?,?,?)`);

    newItem.run(
      source,
      "reply",
      turn,
      JSON.stringify({ agentMessage: { text }, itemId: "reply" }),
      9007199254740993n,
      9007199254740993n,
    );
    newItem.run(
      source,
      "later",
      later,
      JSON.stringify({ itemId: "later", agentMessage: { text: "Excluded reply" } }),
      9007199254740995n,
      9007199254740995n,
    );
    const foreign = Bun.randomUUIDv7();
    const foreignProject = Bun.randomUUIDv7();
    const foreignThread = Bun.randomUUIDv7();
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'other@test','Other','user')").run(foreign);
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Other','other')").run(
      foreignProject,
      foreign,
    );
    newThread.run(foreignThread, foreignThread, foreignProject, foreign, null, null);
    newItem.run(
      foreignThread,
      "reply",
      null,
      JSON.stringify({ itemId: "reply", agentMessage: { text: "Private".repeat(5000) } }),
      1,
      1,
    );
    newThread.run(fork, fork, project, owner, source, turn);
    db.query("INSERT INTO thread_replication_sources(thread_id) VALUES(?) ON CONFLICT DO NOTHING").run(fork);
    db.query("INSERT INTO thread_replication_clock(thread_id,owner_user_id) VALUES(?,?) ON CONFLICT DO NOTHING").run(
      fork,
      owner,
    );

    const selection = {
      itemIds: ["reply", "later", "reply"],
      turnIds: [turn, later],
      noticeSeqs: [],
      interactionIds: [],
    };

    const selected = () =>
      runtime.runPromise(GatewayStore.use((store) => store.snapshot(fork, undefined, false, undefined, selection)));

    const full = await runtime.runPromise(GatewayStore.use((store) => store.snapshot(fork)));
    expect(full.turns.map((t) => t.id)).toEqual([turn]);
    expect(full.items[0]?.item?.content).toMatchObject({ case: "agentMessage", value: { text } });
    expect(full.lastSeq).toBe(9007199254740995n);
    const result = await selected();
    const [item] = result.items;
    expect(result.items.length).toBe(1);
    expect(item).toMatchObject({
      fromThreadId: source,
      inherited: true,
      firstSeq: 9007199254740993n,
      contentRef: { sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: BigInt(bytes.length) },
    });
    expect(item?.item?.content.value).not.toEqual(full.items[0]?.item?.content.value);

    const saved = db
      .query<{ data: Uint8Array; original_bytes: number }, [string]>(
        "SELECT canopy_unpack(data,original_bytes) AS data,original_bytes FROM thread_replication_content WHERE thread_id=?",
      )
      .all(fork);

    expect(saved).toHaveLength(1);
    expect(saved[0]?.original_bytes).toBe(bytes.length);
    expect(Buffer.from(saved[0]!.data).equals(bytes)).toBe(true);

    const page = await runtime.runPromise(
      GatewayStore.use((s) =>
        s.snapshot(fork, undefined, false, {
          pageSize: 1,
          beforeTurnId: "",
          targetItemId: "reply",
          historyVersion: full.historyVersion,
          fromTurnId: "",
        }),
      ),
    );

    expect(page.window).toMatchObject({ ids: [turn], before: turn, reset: false });

    db.query(`INSERT INTO thread_rewinds(id,thread_id,owner_user_id,turn_id,client_request_id,status,source_provider_thread_id,command_id,completed_seq)
      VALUES(?,?,?,?,'rewind','completed','session',?,9007199254740992)`).run(
      rewind,
      source,
      owner,
      turn,
      Bun.randomUUIDv7(),
    );
    db.query("INSERT INTO thread_rewind_turns(rewind_id,turn_id) VALUES(?,?)").run(rewind, turn);
    const hidden = await selected();
    expect(hidden.turns).toEqual([]);
    expect(hidden.items).toEqual([]);
    db.query("UPDATE thread_rewinds SET restored_seq=9007199254740993,status='restored' WHERE id=?").run(rewind);
    expect((await selected()).turns.map((t) => t.id)).toEqual([turn]);

    // The source projection changed after the fork. Rebuild the frozen reply
    // from a payload-only event after its bytes have been packed on disk.
    const reply = JSON.stringify({ itemCompleted: { item: { itemId: "reply", agentMessage: { text } } } });
    db.query(`INSERT INTO thread_events(thread_id,seq,event_id,turn_id,origin,kind,item_id,payload,occurred_at)
      VALUES(?,9007199254740993,?,?,'worker','item_completed','reply',?,'2026-01-02T03:04:06.123456Z')`).run(
      source,
      Bun.randomUUIDv7(),
      turn,
      reply,
    );
    db.query(`UPDATE thread_items SET last_seq=9007199254740994,content=?
      WHERE thread_id=? AND item_id='reply'`).run(
      JSON.stringify({ itemId: "reply", agentMessage: { text: "Excluded reply" } }),
      source,
    );
    db.exec("UPDATE thread_storage_compaction SET ready_at=''");
    expect(await runtime.runPromise(compactStorage(owner))).toBe(true);
    expect(db.query("SELECT payload_bytes FROM thread_events WHERE thread_id=?").values(source)).toEqual([
      [Buffer.byteLength(reply)],
    ]);

    const admission = Bun.randomUUIDv7();
    newTurn.run(admission, fork, 1, 1, 2, owner);
    db.query(`INSERT INTO thread_provider_switches(id,thread_id,command_id,source_provider,source_session_id,target_provider,target_session_id,through_seq,state)
      VALUES(?,?,?,'anthropic','from','codex','to',2,'completed')`).run(admission, fork, Bun.randomUUIDv7());

    const read = (user: string, cursor?: string, itemId = "reply") =>
      runtime.runPromise(
        SqlClient.SqlClient.use((sql) =>
          readProviderHistory(sql, user, fork, { item_id: itemId, max_text_bytes: 24, ...(cursor && { cursor }) }),
        ),
      );

    expect(await runtime.runPromise(SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, fork, 2n)))).toContain(
      "Source reply",
    );
    const prefix = await runtime.runPromise(forkHistoryContext(fork));
    expect(prefix).toContain("Source reply");
    expect(prefix).not.toContain("Excluded reply");
    expect(prefix).not.toContain(admission);
    expect(prefix).not.toContain("Private");
    const first = await read(owner);
    expect(first.entries[0]?.text).toBe(text.slice(0, 24));
    const next = await read(owner, first.next_cursor!);
    expect(next.entries[0]?.offset).toBe(24);
    const denial = await read(Bun.randomUUIDv7()).then(() => "", String);
    expect(denial).toContain("no completed provider handoff");

    // A provider can supply its own case-sensitive clientId when the turn has no stored input.
    const steer = "abcde000-0000-4000-8000-000000000001";
    db.query("UPDATE turns SET input='{}' WHERE id=?").run(admission);
    db.query(`INSERT INTO turn_steers(id,thread_id,turn_id,author_user_id,input,status,delivered_seq)
      VALUES(?,?,?,?,'{"text":"steered"}','delivered',1)`).run(steer, fork, admission, owner);

    const message = db.query(`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES(?,?,?,'user_message','completed',?,?,?)`);

    for (const [seq, itemId, clientId] of [
      [1, "echo", steer],
      [2, "own", steer.toUpperCase()],
    ] as const) {
      message.run(
        fork,
        itemId,
        admission,
        JSON.stringify({ itemId, userMessage: { text: "steered", clientId } }),
        seq,
        seq,
      );
    }

    expect((await read(owner, undefined, "echo")).entries).toEqual([]);
    expect((await read(owner, undefined, "own")).entries).toMatchObject([{ item_id: "own", text: "steered" }]);
    expect((await read(owner, undefined, "OWN")).entries).toEqual([]);

    newItem.run(
      fork,
      "reply",
      admission,
      JSON.stringify({ itemId: "reply", agentMessage: { text: "Fork reply" } }),
      1,
      2,
    );
    const both = await selected();
    expect(both.items.map((row) => [row.fromThreadId, row.item?.itemId, row.inherited, row.firstSeq])).toEqual([
      [source, "reply", true, 9007199254740993n],
      ["", "reply", false, 1n],
    ]);

    const empty = await runtime.runPromise(
      GatewayStore.use((store) => store.snapshot(fork, undefined, false, undefined, { ...selection, itemIds: [] })),
    );

    expect(empty.items).toEqual([]);
    expect(empty.turns.map((row) => toUiTurn(row).firstItemSeq)).toEqual([9007199254740993n]);
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bounded item and content queries probe the full item key for each fork ancestor", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-fork-plan-"));
  const file = join(dir, "gateway.sqlite");

  try {
    {
      using db = new Database(file, { create: true });
      createSqliteSchema(db);
    }

    const plans = await Effect.runPromise(
      SqlClient.SqlClient.use((sql) =>
        Effect.gen(function* () {
          const queries: Statement.Fragment[] = [];
          yield* snapshotItems(sql, Bun.randomUUIDv7(), ["item"], undefined, false, true).pipe(
            Effect.provideService(Statement.CurrentTransformer, (statement) => {
              queries.push(statement);

              return Effect.succeed(statement);
            }),
          );

          return yield* Effect.forEach(queries, (query) => sql<{ detail: string }>`EXPLAIN QUERY PLAN ${query}`);
        }),
      ).pipe(Effect.provide(sqliteLayer(file, { existing: true }))),
    );

    expect(plans).toHaveLength(2);

    for (const plan of plans)
      expect(
        plan.some(
          (row) => row.detail.includes("SEARCH v USING INDEX") && row.detail.includes("(thread_id=? AND item_id=?)"),
        ),
      ).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
