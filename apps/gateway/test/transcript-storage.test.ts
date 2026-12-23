import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create, toBinary, type JsonValue, type MessageInitShape } from "@bufbuild/protobuf";
import {
  ItemDeltaField,
  ItemStatus,
  ThreadEventSchema,
  TurnOrigin,
  ui,
  TurnOutcome,
  type ThreadEvent,
} from "@canopy/contracts";
import { dockerAvailable, startPostgres, type TestPostgres } from "@canopy/db/testing";
import { Effect, Layer, ManagedRuntime, Tracer } from "effect";
import { SqlClient } from "effect/sql";
import { createHash, randomBytes } from "node:crypto";
import { GatewayStore, Ingest } from "../src/store/index.ts";
import { storeHooksLayer } from "../src/store-hooks.ts";
import {
  forkHistoryContext,
  providerHistoryBudget,
  providerHistoryContext,
  readProviderHistory,
} from "../src/store/provider-history.ts";
import { compactTranscript } from "../src/maintenance/transcript.ts";

let pg: TestPostgres;
let runtime: ManagedRuntime.ManagedRuntime<Ingest | GatewayStore | SqlClient.SqlClient, unknown>;
const id = () => Bun.randomUUIDv7();

const query = <A extends object>(text: string, params: unknown[] = []) =>
  runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(text, params)));

/** User, worker, project, workspace and a main thread with one queued user turn. */
async function seed() {
  const ids = { user: id(), worker: id(), project: id(), workspace: id(), thread: id(), turn: id() };
  await query(`INSERT INTO users (id, email, display_name, role) VALUES ($1, $2, 'U', 'user')`, [
    ids.user,
    `${ids.user}@x`,
  ]);
  await query(`INSERT INTO workers (id, owner_user_id, name, credential_hash) VALUES ($1, $2, 'w', 'h')`, [
    ids.worker,
    ids.user,
  ]);
  await query(`INSERT INTO projects (id, owner_user_id, name, slug) VALUES ($1::uuid, $2, 'P', $1::text)`, [
    ids.project,
    ids.user,
  ]);
  await query(`INSERT INTO project_workspaces (id, project_id, worker_id, root_path) VALUES ($1, $2, $3, '/repo')`, [
    ids.workspace,
    ids.project,
    ids.worker,
  ]);
  await query(
    `INSERT INTO threads (id, project_id, owner_user_id, kind, root_thread_id, runtime, provider, worker_id, workspace_id, cwd)
     VALUES ($1, $2, $3, 'main', $1, 'worker', 'codex', $4, $5, '/repo')`,
    [ids.thread, ids.project, ids.user, ids.worker, ids.workspace],
  );
  await query(
    `INSERT INTO turns (id, thread_id, ordinal, trigger, author_user_id, input) VALUES ($1, $2, 1, 'user', $3, '{"text":"hi"}')`,
    [ids.turn, ids.thread, ids.user],
  );

  return ids;
}

type Body = NonNullable<MessageInitShape<typeof ThreadEventSchema>["body"]>;

const event = (threadId: string, journalSeq: number, turnId: string, body?: Body): ThreadEvent =>
  create(ThreadEventSchema, {
    threadId,
    journalSeq: BigInt(journalSeq),
    eventId: id(),
    turnId,
    ...(body && { body }),
    rawJson: '{"method":"x"}',
  });

describe.skipIf(!dockerAvailable)("transcript storage on PostgreSQL", () => {
  beforeAll(async () => {
    pg = await startPostgres({ migrated: true });
    runtime = ManagedRuntime.make(
      Layer.mergeAll(Ingest.layer, GatewayStore.layer(randomBytes(32))).pipe(
        Layer.provide(storeHooksLayer),
        Layer.provideMerge(pg.layer),
      ),
    );
    await query(
      `CREATE TABLE projection_writes(thread_id uuid,item_id text,writes int,PRIMARY KEY(thread_id,item_id))`,
    );
    await query(`CREATE FUNCTION record_projection_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      INSERT INTO projection_writes VALUES(NEW.thread_id,NEW.item_id,1)
      ON CONFLICT(thread_id,item_id) DO UPDATE SET writes=projection_writes.writes+1;
      RETURN NEW; END $$`);
    await query(`CREATE TRIGGER record_projection_write AFTER INSERT OR UPDATE ON thread_items
      FOR EACH ROW EXECUTE FUNCTION record_projection_write()`);
  }, 60_000);
  afterAll(async () => {
    await runtime?.dispose();
    await pg?.stop();
  });

  test("provider handoff freezes fork items, delivers steers once and paginates only visible redacted results", async () => {
    const ids = await seed();
    const steer = id();
    const fileId = id();
    await query("UPDATE workers SET capabilities=jsonb_build_object('attachmentsRoot','/attached') WHERE id=$1", [
      ids.worker,
    ]);
    const data = Buffer.from("fixture");
    const digest = createHash("sha256").update(data).digest("hex");
    await query("INSERT INTO blobs(sha256,data,size_bytes,mime_type) VALUES($1,$2,$3,'text/plain')", [
      digest,
      data,
      data.length,
    ]);
    await query(
      `INSERT INTO attachments(id,owner_user_id,thread_id,turn_id,sha256,kind,name,mime_type,size_bytes) VALUES($1,$2,$3,$4,$5,'file','notes.txt','text/plain',$6)`,
      [fileId, ids.user, ids.thread, ids.turn, digest, data.length],
    );
    const output = "line of test output\n".repeat(900) + "src/last.ts FAILED";
    await query(`UPDATE turns SET input=$2::jsonb WHERE id=$1`, [
      ids.turn,
      JSON.stringify({
        text: "original task",
        message: "original task",
        quotes: [{ text: "keep the ordering" }],
        attachments: [{ id: fileId, name: "notes.txt", mimeType: "text/plain" }],
      }),
    ]);
    await query(
      `INSERT INTO turn_steers(id,thread_id,turn_id,author_user_id,input) VALUES($1,$2,$3,$4,'{"text":"use blue"}')`,
      [steer, ids.thread, ids.turn, ids.user],
    );

    const contents: Body[] = [
      { case: "turnStarted", value: { providerTurnRef: "t", origin: TurnOrigin.COMMAND } },
      {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "echo",
            status: ItemStatus.COMPLETED,
            content: { case: "userMessage", value: { text: "original task", clientId: ids.turn } },
          },
        },
      },
      {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "steer",
            status: ItemStatus.COMPLETED,
            content: { case: "userMessage", value: { text: "use blue", clientId: steer } },
          },
        },
      },
      {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "reason",
            status: ItemStatus.COMPLETED,
            content: { case: "reasoning", value: { text: "private thoughts" } },
          },
        },
      },
      {
        case: "itemStarted",
        value: {
          item: {
            itemId: "cmd",
            status: ItemStatus.IN_PROGRESS,
            content: { case: "commandExecution", value: { command: "bun test", output: "first line\n" } },
          },
        },
      },
      { case: "itemDelta", value: { itemId: "cmd", field: ItemDeltaField.OUTPUT, chunk: output } },
      {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "cred",
            status: ItemStatus.COMPLETED,
            content: {
              case: "toolCall",
              value: {
                name: "request_secret",
                output: "/private/thread-secrets/lease-secret",
              },
            },
          },
        },
      },
      {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "answer",
            status: ItemStatus.COMPLETED,
            content: { case: "agentMessage", value: { text: "Bearer TEST_CREDENTIAL" } },
          },
        },
      },
      { case: "turnFinished", value: { providerTurnRef: "t", outcome: TurnOutcome.COMPLETED } },
      {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "cmd",
            status: ItemStatus.COMPLETED,
            content: { case: "commandExecution", value: { command: "bun test", exitCode: 0, output: "later result" } },
          },
        },
      },
    ];

    await runtime.runPromise(
      Ingest.use((i) =>
        i.ingest(
          ids.worker,
          "history",
          contents.map((b, n) => event(ids.thread, n + 1, ids.turn, b)),
        ),
      ),
    );
    const fork = id();
    await query(
      `INSERT INTO threads(id,project_id,owner_user_id,kind,parent_thread_id,root_thread_id,depth,runtime,provider,worker_id,workspace_id,cwd,fork_source_thread_id,fork_after_turn_id,status)
       VALUES($1,$2,$3,'side',$4,$4,1,'worker','codex',$5,$6,'/repo',$4,$7,'idle')`,
      [fork, ids.project, ids.user, ids.thread, ids.worker, ids.workspace, ids.turn],
    );

    await query(
      `INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
       VALUES($1,$2,1,'user',$3,'{"text":"newly queued switch input"}')`,
      [id(), fork, ids.user],
    );

    const full = await runtime.runPromise(
      SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, fork, 0n, undefined, 65536)),
    );

    const prefix = await runtime.runPromise(forkHistoryContext(fork));

    for (const kept of ["original task", "use blue", "[redacted]"]) expect(prefix).toContain(kept);

    for (const excluded of [
      "private thoughts",
      "bun test",
      "first line",
      "lease-secret",
      "TEST_CREDENTIAL",
      "newly queued switch input",
    ])
      expect(prefix).not.toContain(excluded);

    for (const kept of [
      "original task",
      "keep the ordering",
      `/attached/${ids.thread}/${fileId}/notes.txt`,
      "use blue",
      output.split("\n").at(-1)!,
      "outcome unconfirmed",
      "[redacted]",
    ])
      expect(full).toContain(kept);

    for (const excluded of ["private thoughts", "later result", "lease-secret", "TEST_CREDENTIAL"])
      expect(full).not.toContain(excluded);
    expect(full.match(/use blue/g)).toHaveLength(1);
    expect(full.match(/original task/g)).toHaveLength(1);
    expect(full).not.toContain("newly queued switch input");
    expect(await runtime.runPromise(SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, fork, 0n, 0n)))).toBe(
      "",
    );

    const budget = providerHistoryBudget(4096, "Continue");

    const bounded = await runtime.runPromise(
      SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, fork, 0n, undefined, budget)),
    );

    expect(Buffer.byteLength(bounded)).toBeLessThanOrEqual(budget);
    expect(bounded).toContain("original task");
    expect(bounded).toContain("read_provider_history");

    const read = (owner: string, args: Parameters<typeof readProviderHistory>[3]) =>
      runtime.runPromise(SqlClient.SqlClient.use((sql) => readProviderHistory(sql, owner, ids.thread, args)));

    await expect(read(ids.user, {})).rejects.toThrow("no completed provider handoff");
    await query(
      `INSERT INTO thread_provider_switches(id,thread_id,command_id,source_provider,source_session_id,target_provider,target_session_id,state,through_seq)
      VALUES($1,$2,$3,'codex','old','claude','new','completed',9)`,
      [ids.turn, ids.thread, id()],
    );
    await expect(read(id(), {})).rejects.toThrow("no completed provider handoff");
    expect((await read(ids.user, { query: "src/last.ts" })).entries[0]?.text).toContain("src/last.ts FAILED");
    const first = await read(ids.user, { item_id: "cmd" });
    await query(
      `INSERT INTO worker_model_catalogs(worker_id,config_version,profiles)
      VALUES($1,1,'[{"provider":"PROVIDER_CODEX","profileId":"native","models":[{"id":"small","isDefault":true,"contextWindowTokens":1024}]}]')`,
      [ids.worker],
    );
    const smallPage = await read(ids.user, { item_id: "cmd" });
    expect(Buffer.byteLength(smallPage.entries[0]!.text)).toBe(256);
    await query("DELETE FROM worker_model_catalogs WHERE worker_id=$1", [ids.worker]);
    expect(first.entries[0]?.text).toStartWith("bun test\nfirst line");
    expect(first.next_cursor).toBeString();
    let cursor = first.next_cursor;
    let text = first.entries[0]!.text;

    while (cursor) {
      const next = await read(ids.user, { item_id: "cmd", cursor });
      text += next.entries.map((e) => e.text).join("");
      cursor = next.next_cursor;
    }

    expect(text).toBe("bun test\nfirst line\n" + output);
    const rewindId = id();
    await query(
      `INSERT INTO thread_rewinds(id,thread_id,owner_user_id,turn_id,client_request_id,status,source_provider_thread_id,command_id,completed_seq)
      VALUES($1,$2,$3,$4,'hide','completed','old',$5,10)`,
      [rewindId, ids.thread, ids.user, ids.turn, id()],
    );
    await query(`INSERT INTO thread_rewind_turns(rewind_id,turn_id) VALUES($1,$2)`, [rewindId, ids.turn]);
    expect((await read(ids.user, { item_id: "cmd", cursor: first.next_cursor! })).entries).toEqual([]);
    await query("UPDATE turns SET rewind_id=$1 WHERE id=$2", [rewindId, ids.turn]);
    await expect(read(ids.user, { item_id: "cmd", cursor: first.next_cursor! })).rejects.toThrow(
      "no completed provider handoff",
    );
    expect(
      await runtime.runPromise(
        SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, fork, 0n, undefined, 65536)),
      ),
    ).toBe(full);
  });

  test("provider handoff reads selected records and searches older output with bounded pages", async () => {
    const ids = await seed();
    const output = "line of test output\n".repeat(3200) + "deep marker from old run";
    const data = Buffer.from(output);
    const hash = createHash("sha256").update(data).digest("hex");
    await query("INSERT INTO blobs(sha256,mime_type,data,size_bytes) VALUES($1,'text/plain',$2,$3)", [
      hash,
      data,
      data.length,
    ]);
    await query("INSERT INTO thread_blobs(thread_id,sha256,verified) VALUES($1,$2,true)", [ids.thread, hash]);
    await query(
      `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
       SELECT $1,'run-'||n,'command_execution','completed',
       jsonb_build_object('itemId','run-'||n,'status','ITEM_STATUS_COMPLETED','commandExecution',
        jsonb_build_object('command','run '||n) || CASE WHEN n=55 THEN
          jsonb_build_object('outputBlob',jsonb_build_object('sha256',$2::text,'mimeType','text/plain','sizeBytes',$3::int))
          ELSE jsonb_build_object('output','exit '||n) END),n,n FROM generate_series(1,120) n`,
      [ids.thread, hash, data.length],
    );
    await query("UPDATE threads SET last_seq=120 WHERE id=$1", [ids.thread]);
    await query(
      `INSERT INTO thread_provider_switches(id,thread_id,command_id,source_provider,source_session_id,target_provider,target_session_id,state,through_seq)
      VALUES($1,$2,$3,'codex','old','claude','new','completed',120)`,
      [ids.turn, ids.thread, id()],
    );

    const spans: Tracer.Span[] = [];

    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);

        return span;
      },
    });

    const context = await runtime.runPromise(
      SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, ids.thread, 120n, undefined, 4096)).pipe(
        Effect.withTracer(tracer),
      ),
    );

    const blobReads = () => spans.filter((s) => String(s.attributes.get("db.query.text")).includes("substring(b.data"));
    expect(spans.some((s) => s.attributes.has("db.query.text"))).toBe(true);
    expect(blobReads()).toHaveLength(0);
    expect(context).toContain("read_provider_history");
    expect(context).toContain("exit 120");

    const read = (args: Parameters<typeof readProviderHistory>[3]) =>
      runtime.runPromise(
        SqlClient.SqlClient.use((sql) => readProviderHistory(sql, ids.user, ids.thread, args)).pipe(
          Effect.withTracer(tracer),
        ),
      );

    const first = await read({ query: "deep marker" });
    expect(first.entries).toEqual([]);
    expect(blobReads()).toHaveLength(0);
    expect(first.next_cursor).toBeString();
    const found = await read({ query: "deep marker", cursor: first.next_cursor! });
    expect(found.entries[0]?.item_id).toBe("run-55");
    expect(found.entries[0]?.text).toContain("deep marker from old run");
    expect(blobReads().length).toBeGreaterThan(0);
    let page = await read({ item_id: "run-55" });
    let reconstructed = page.entries.map((e) => e.text).join("");

    while (page.next_cursor) {
      page = await read({ item_id: "run-55", cursor: page.next_cursor });
      reconstructed += page.entries.map((e) => e.text).join("");
    }

    expect(reconstructed).toBe("run 55\n" + output);
  });

  test("provider handoff includes visible moved turns and reads textual blobs only through their verified thread", async () => {
    const ids = await seed();
    const turn = id();
    const hidden = id();
    const bytes = Buffer.from("log from this thread");
    const foreign = Buffer.from("another owner's log");
    const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

    for (const data of [bytes, foreign])
      await query(`INSERT INTO blobs(sha256,mime_type,data,size_bytes) VALUES($1,'text/plain',$2,$3)`, [
        sha(data),
        data,
        data.length,
      ]);
    await query("INSERT INTO thread_blobs(thread_id,sha256,verified) VALUES($1,$2,true),($1,$3,false)", [
      ids.thread,
      sha(bytes),
      sha(foreign),
    ]);

    const snapshot = create(ui.ThreadSnapshotSchema, {
      lastSeq: 7n,
      turns: [
        { id: turn, ordinal: 1, status: "completed", trigger: "agent_bus", inputText: "earlier assignment" },
        {
          id: hidden,
          ordinal: 2,
          status: "completed",
          trigger: "user",
          inputText: "undone input" + "x".repeat(4 * 1024 * 1024),
          rewindId: id(),
        },
      ],
      steers: [
        {
          id: id(),
          turnId: turn,
          status: "delivered",
          text: "moved correction",
          quotes: [{ text: "release checklist" }],
        },
      ],
      items: [bytes, foreign].map((data, n) => ({
        turnId: turn,
        firstSeq: BigInt(n + 1),
        item: {
          itemId: "command-" + n,
          status: ItemStatus.COMPLETED,
          content: {
            case: "commandExecution",
            value: {
              command: "check " + n,
              outputBlob: { sha256: sha(data), mimeType: "text/plain", sizeBytes: BigInt(data.length) },
            },
          },
        },
      })),
    });

    await query(
      "INSERT INTO computer_moved_threads(thread_id,from_node_id,history,ordinal_turn_id) VALUES($1,'previous',$2,$3)",
      [ids.thread, toBinary(ui.ThreadSnapshotSchema, snapshot), id()],
    );
    await query("UPDATE threads SET last_seq=8 WHERE id=$1", [ids.thread]);

    const context = await runtime.runPromise(
      SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, ids.thread, 8n)),
    );

    expect(context).toContain('"role":"agent"');
    expect(context).toContain("earlier assignment");
    expect(context).toContain("moved correction");
    expect(context).toContain("Quote: release checklist");
    expect(context).toContain("log from this thread");
    expect(context).toContain("[output unavailable]");
    expect(context).not.toContain("another owner's log");
    expect(context).not.toContain("undone input");
    expect(
      await runtime.runPromise(SqlClient.SqlClient.use((sql) => providerHistoryContext(sql, ids.thread, 8n, 7n))),
    ).toBe("");
  });

  test("coalesced deltas preserve the last effective sequence after a completed item", async () => {
    const ids = await seed();
    await runtime.runPromise(
      Ingest.use((i) =>
        i.ingest(ids.worker, "delta-barrier", [
          event(ids.thread, 1, ids.turn, {
            case: "turnStarted",
            value: { providerTurnRef: "t", origin: TurnOrigin.COMMAND },
          }),
          event(ids.thread, 2, ids.turn, {
            case: "itemStarted",
            value: {
              item: {
                itemId: "message",
                status: ItemStatus.IN_PROGRESS,
                content: { case: "agentMessage", value: { text: "" } },
              },
            },
          }),
          event(ids.thread, 3, ids.turn, {
            case: "itemDelta",
            value: { itemId: "message", field: ItemDeltaField.TEXT, chunk: "hello" },
          }),
          event(ids.thread, 4, ids.turn, {
            case: "itemDelta",
            value: { itemId: "message", field: ItemDeltaField.TEXT, chunk: "" },
          }),
          event(ids.thread, 5, ids.turn, {
            case: "itemCompleted",
            value: {
              item: {
                itemId: "message",
                status: ItemStatus.COMPLETED,
                content: { case: "agentMessage", value: { text: "hello" } },
              },
            },
          }),
          event(ids.thread, 6, ids.turn, {
            case: "itemDelta",
            value: { itemId: "message", field: ItemDeltaField.TEXT, chunk: "late" },
          }),
        ]),
      ),
    );

    const [item] = await query<{ content: { agentMessage: { text: string } }; last_seq: bigint }>(
      `SELECT content,last_seq FROM thread_items WHERE thread_id=$1 AND item_id='message'`,
      [ids.thread],
    );

    expect(item).toMatchObject({ content: { agentMessage: { text: "hello" } }, last_seq: 5n });
    expect(
      (
        await query<{ writes: number }>(
          `SELECT writes FROM projection_writes WHERE thread_id=$1 AND item_id='message'`,
          [ids.thread],
        )
      )[0]?.writes,
    ).toBe(3);
  });

  test("lossless raw references reduce settled JSON bytes and survive a fork and fresh read", async () => {
    const ids = await seed();
    const text = "provider text retained in the canonical item payload ".repeat(30);

    const rawJson = `{"method":"item/completed","params":{"item":{"id":"answer","text":${JSON.stringify(text)},"providerMetadata":{"usage":17,"opaque":"keep","large":12345678901234567890,"decimal":1.10,"exponent":1E+2,"negativeZero":-0}}}}`;

    const rawEvent = {
      ...event(ids.thread, 3, ids.turn, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "answer",
            status: ItemStatus.COMPLETED,
            content: { case: "agentMessage" as const, value: { text } },
          },
        },
      }),
      rawJson,
    };

    await runtime.runPromise(
      Ingest.use((i) =>
        i.ingest(ids.worker, "raw-bytes", [
          event(ids.thread, 1, ids.turn, {
            case: "turnStarted",
            value: { providerTurnRef: "t", origin: TurnOrigin.COMMAND },
          }),
          event(ids.thread, 2, ids.turn, {
            case: "itemStarted",
            value: {
              item: {
                itemId: "answer",
                status: ItemStatus.IN_PROGRESS,
                content: { case: "agentMessage", value: { text: "" } },
              },
            },
          }),
          rawEvent,
          event(ids.thread, 4, ids.turn, {
            case: "turnFinished",
            value: { outcome: TurnOutcome.COMPLETED, providerTurnRef: "t" },
          }),
          {
            ...event(ids.thread, 5, ""),
            rawJson: JSON.stringify({ provider: "unknown", image: "data:image/png;base64,x" }),
          },
        ]),
      ),
    );

    await query(
      `UPDATE thread_events SET raw=$2::jsonb,raw_payload_refs=NULL,recorded_at=now()-interval '2 hours' WHERE thread_id=$1 AND seq=3`,
      [ids.thread, rawJson],
    );
    await query(`UPDATE thread_events SET recorded_at=now()-interval '2 hours' WHERE thread_id=$1`, [ids.thread]);

    const [before] = await query<{ raw_bytes: bigint; digest: string }>(
      `SELECT pg_column_size(raw)::bigint AS raw_bytes,md5(raw::text) AS digest FROM thread_events WHERE thread_id=$1 AND seq=3`,
      [ids.thread],
    );

    await runtime.runPromise(SqlClient.SqlClient.use((sql) => compactTranscript(sql, ids.user)));

    const [after] = await query<{ raw_bytes: bigint; raw: JsonValue; payload: JsonValue; refs: JsonValue }>(
      `SELECT pg_column_size(raw)::bigint AS raw_bytes,
              raw,payload,raw_payload_refs AS refs FROM thread_events WHERE thread_id=$1 AND seq=3`,
      [ids.thread],
    );

    expect(after.raw_bytes).toBeLessThan(before.raw_bytes);

    const [reconstructed] = await query<{ value: JsonValue }>(
      `SELECT thread_event_raw(raw,payload,raw_payload_refs) AS value FROM thread_events WHERE thread_id=$1 AND seq=3`,
      [ids.thread],
    );

    expect(reconstructed.value).toMatchObject({ method: "item/completed" });

    const [rawCheck] = await query<{ digest: string }>(
      `SELECT md5(thread_event_raw(raw,payload,raw_payload_refs)::text) AS digest
       FROM (SELECT raw,payload,raw_payload_refs
             FROM thread_events WHERE thread_id=$1 AND seq=3) checked`,
      [ids.thread],
    );

    expect(rawCheck.digest).toBe(before.digest);
    expect(
      (await query<{ raw: JsonValue }>(`SELECT raw FROM thread_events WHERE thread_id=$1 AND seq=5`, [ids.thread]))[0]!
        .raw,
    ).toEqual(JSON.parse(JSON.stringify({ provider: "unknown", image: "data:image/png;base64,x" })));

    const fork = id();
    await query(
      `INSERT INTO threads(id,project_id,owner_user_id,kind,parent_thread_id,root_thread_id,depth,runtime,provider,worker_id,workspace_id,cwd,fork_source_thread_id,fork_after_turn_id,status)
       VALUES($1,$2,$3,'side',$4,$4,1,'worker','codex',$5,$6,'/repo',$4,$7,'idle')`,
      [fork, ids.project, ids.user, ids.thread, ids.worker, ids.workspace, ids.turn],
    );

    const visible = await query<{ kind: string; payload: JsonValue }>(`SELECT kind,payload FROM thread_timeline($1)`, [
      fork,
    ]);

    expect(visible.some((row) => row.kind === "item_completed")).toBe(true);

    const fresh = ManagedRuntime.make(
      Layer.mergeAll(Ingest.layer, GatewayStore.layer(randomBytes(32))).pipe(
        Layer.provide(storeHooksLayer),
        Layer.provideMerge(pg.layer),
      ),
    );

    try {
      const snapshot = await fresh.runPromise(GatewayStore.use((store) => store.snapshot(ids.thread)));
      expect(snapshot.items.find((item) => item.item?.itemId === "answer")?.item?.content).toMatchObject({
        case: "agentMessage",
        value: { text },
      });
    } finally {
      await fresh.dispose();
    }
  });

  test("tool arguments and results use verified JSON references, including during historical compaction", async () => {
    const ids = await seed();

    const input = JSON.stringify({
      paths: Array.from({ length: 40 }, (_, i) => `apps/gateway/src/feature-${i}/index.ts`),
    });

    const makeResult = (scale: string) =>
      `[{"text":${JSON.stringify(input.repeat(2))}, "scale":${scale}, "number":12345678901234567890}]`;

    const result = makeResult("1.10");

    const file = {
      path: "apps/gateway/src/handler.ts",
      kind: "update",
      diff: Array.from({ length: 60 }, (_, i) => `+export const handler${i} = () => readHistory(${i});`).join("\n"),
    };

    const tool = (seq: number, rawResult: string, output = result): ThreadEvent => ({
      ...event(ids.thread, seq, ids.turn, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: `tool-${seq}`,
            status: ItemStatus.COMPLETED,
            content: { case: "toolCall", value: { inputJson: input, output } },
          },
        },
      }),
      rawJson: `{"method":"item/completed","params":{"item":{"arguments":${input},"result":{"content":${rawResult}}}}}`,
    });

    const exact = tool(2, result);
    const differentScale = tool(3, makeResult("1.1"));
    const imageContent = JSON.stringify([{ type: "image", mimeType: "image/png", data: "A".repeat(3200) }]);
    const image = tool(5, imageContent, imageContent);

    const patch = {
      ...event(ids.thread, 4, ids.turn, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "patch",
            status: ItemStatus.COMPLETED,
            content: { case: "fileChange", value: { changes: [file] } },
          },
        },
      }),
      rawJson: JSON.stringify({ method: "item/completed", params: { item: { changes: [file] } } }),
    };

    await runtime.runPromise(
      Ingest.use((i) =>
        i.ingest(ids.worker, "structured-raw", [
          event(ids.thread, 1, ids.turn, {
            case: "turnStarted",
            value: { providerTurnRef: "t", origin: TurnOrigin.COMMAND },
          }),
          exact,
          differentScale,
          patch,
          image,
          event(ids.thread, 6, ids.turn, {
            case: "turnFinished",
            value: { outcome: TurnOutcome.COMPLETED, providerTurnRef: "t" },
          }),
        ]),
      ),
    );

    const stored = (seq: number, raw: string) =>
      query<{ exact: boolean; refs: number | null }>(
        `SELECT thread_event_raw(raw,payload,raw_payload_refs)::text=($3::jsonb)::text AS exact,
              jsonb_array_length(raw_payload_refs) AS refs FROM thread_events WHERE thread_id=$1 AND seq=$2`,
        [ids.thread, seq, raw],
      );

    expect(await stored(2, exact.rawJson)).toEqual([{ exact: true, refs: 2 }]);
    expect(await stored(3, differentScale.rawJson)).toEqual([{ exact: true, refs: 1 }]);
    expect(await stored(4, patch.rawJson)).toEqual([{ exact: true, refs: 1 }]);
    expect(await stored(5, image.rawJson)).toEqual([{ exact: true, refs: null }]);

    await query(`UPDATE thread_events SET raw=$2::jsonb,raw_payload_refs=NULL WHERE thread_id=$1 AND seq=2`, [
      ids.thread,
      exact.rawJson,
    ]);
    await query(`UPDATE thread_events SET recorded_at=now()-interval '2 hours' WHERE thread_id=$1`, [ids.thread]);
    await runtime.runPromise(SqlClient.SqlClient.use((sql) => compactTranscript(sql, ids.user)));

    expect(await stored(2, exact.rawJson)).toEqual([{ exact: true, refs: 2 }]);
  });
});
