import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { CommandSchema, Provider, UsageScope, ItemDeltaField, ThreadEventSchema, TurnOutcome } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect, Layer, ManagedRuntime } from "effect";
import { storeHooksLayer } from "../store-hooks.ts";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { botHistoryResetStore } from "./store-history-reset.ts";
import { BotStore } from "./store.ts";

const uuid = () => crypto.randomUUID();

const storedCommand = toBinary(
  CommandSchema,
  create(CommandSchema, {
    kind: {
      case: "runBotTurn",
      value: {
        provider: Provider.CLAUDE,
        model: "original-model",
        serviceTier: "priority",
        instructions: "private transcript",
      },
    },
  }),
);

function fixture() {
  const file = join(tempDir("canopy-history-reset-"), "gateway.sqlite");

  const owner = uuid(),
    bot = uuid(),
    foreign = uuid(),
    otherBot = uuid();

  const db = new Database(file, { create: true });
  createSqliteSchema(db);

  const runtime = ManagedRuntime.make(
    BotStore.layer(Buffer.alloc(32)).pipe(Layer.provide(storeHooksLayer), Layer.provideMerge(sqliteLayer(file))),
  );

  for (const [id, b] of [
    [owner, bot],
    [foreign, otherBot],
  ] as const) {
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?,'Owner','user')").run(id, id + "@test");
    db.query(
      "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'bot','{}','codex','native')",
    ).run(b, id);
  }

  function turn(id: string, text: string) {
    const t = uuid();
    db.query(
      'INSERT INTO bot_turns(id,bot_id,input,client_request_id,status,checkpoint) VALUES(?,?,?,?,\'completed\',\'[{"role":"user","text":"former transcript"}]\')',
    ).run(t, id, text, t);
    db.query(
      "INSERT INTO bot_messages(id,turn_id,bot_id,message_key,sender_id,recipient_id,text) VALUES(?,?,?,'input','user',?,?)",
    ).run(uuid(), t, id, id, text);

    return t;
  }

  const reset = <A, E>(use: (s: ReturnType<typeof botHistoryResetStore>) => Effect.Effect<A, E>) =>
    runtime.runPromise(SqlClient.SqlClient.use((sql) => use(botHistoryResetStore(sql))));

  return {
    owner,
    bot,
    foreign,
    otherBot,
    db,
    turn,
    reset,
    runtime,
    close: async () => {
      await runtime.dispose();
      db.close();
    },
  };
}

test("reset atomically retires execution content, fences late replay and preserves routine origins and files", async () => {
  const f = fixture();
  const { db, owner, bot, reset } = f;

  try {
    const old = f.turn(bot, "Remember the review date");
    const external = f.turn(f.otherBot, "Foreign history");

    const worker = uuid(),
      call = uuid(),
      post = uuid(),
      routine = call,
      reminder = uuid();

    db.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(?,'Worker',?,?)").run(
      worker,
      worker,
      owner,
    );
    db.query(
      "INSERT INTO worker_commands(id,worker_id,kind,payload,status,expires_at) VALUES(?,?,'runBotTurn',?,'completed','2030-01-01T00:00:00.000000Z')",
    ).run(old, worker, storedCommand);
    db.query(
      "INSERT INTO bot_harness_turns(turn_id,bot_id,command_id,worker_id,text,outcome,items) VALUES(?,?,?,?,'duplicate transcript',?,?)",
    ).run(old, bot, old, worker, TurnOutcome.COMPLETED, JSON.stringify({ reply: "cached reply" }));
    db.query(
      "INSERT INTO bot_harness_events(event_id,turn_id,worker_id,journal_id,journal_seq,payload) VALUES(?,?,?,'journal',1,x'bb')",
    ).run(uuid(), old, worker);

    for (const [id, name] of [
      [call, "create_routine"],
      [post, "post_slack_message"],
      [reminder, "schedule_wakeup"],
    ] as const)
      db.query(
        "INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result) VALUES(?,?,?,?,?,'completed',?)",
      ).run(
        id,
        old,
        id,
        JSON.stringify({ source: "platform", name }),
        JSON.stringify({ note: "old arguments" }),
        JSON.stringify({ note: "old result" }),
      );

    const account = uuid();
    db.query(
      "INSERT INTO messenger_accounts(id,owner_user_id,name,external_id,credentials) VALUES(?,?,'Work','TWORK:BAPP',X'00')",
    ).run(account, owner);
    db.query(
      "INSERT INTO messenger_posts(account_id,owner_user_id,channel_id,message_id,bot_call_id,body) VALUES(?,?,'CTEAM','1700000000.000012',?,'Private progress')",
    ).run(account, owner, post);
    db.query(
      "INSERT INTO bot_routines(id,bot_id,title,instructions,cron,timezone,schedule_text,hops,next_run_at) VALUES(?,?,'Daily','Inspect queue','0 8 * * *','UTC','Daily',1,'2030-01-01T00:00:00.000000Z')",
    ).run(routine, bot);
    db.query(
      "INSERT INTO bot_wakeups(id,bot_id,prompt,run_at,hops) VALUES(?,?,'Check logs','2030-01-01T00:00:00.000000Z',1)",
    ).run(reminder, bot);

    const digest = "0".repeat(64),
      upload = uuid(),
      foreignUpload = uuid();

    db.query("INSERT INTO blobs(sha256,size_bytes,data) VALUES(?,1,x'01')").run(digest);

    for (const [id, o, b, t] of [
      [upload, owner, bot, old],
      [foreignUpload, f.foreign, f.otherBot, external],
    ] as const)
      db.query(
        "INSERT INTO attachments(id,owner_user_id,bot_id,bot_turn_id,sha256,name,mime_type,kind,size_bytes) VALUES(?,?,?,?,?,'file.txt','text/plain','file',1)",
      ).run(id, o, b, t, digest);

    const receipt = await reset((s) => s.begin(owner, bot, "rollover"));
    db.run(
      "CREATE TRIGGER reject_summary BEFORE INSERT ON bot_messages WHEN NEW.message_key='summary' BEGIN SELECT raise(ABORT,'summary write failed'); END;",
    );
    await expect(reset((s) => s.commit(owner, receipt.resetId, "New summary"))).rejects.toThrow();
    expect(db.query("SELECT length(payload) AS bytes FROM worker_commands WHERE id=?").get(old)).toEqual({
      bytes: storedCommand.length,
    });
    expect(db.query("SELECT text FROM bot_messages WHERE turn_id=?").get(old)).toEqual({
      text: "Remember the review date",
    });
    expect(db.query("SELECT body FROM messenger_posts").values()).toEqual([["Private progress"]]);
    db.run("DROP TRIGGER reject_summary");
    await reset((s) => s.commit(owner, receipt.resetId, "New summary"));
    expect(db.query("SELECT body FROM messenger_posts").values()).toEqual([]);
    expect(db.query("SELECT length(payload) AS bytes FROM worker_commands WHERE id=?").get(old)).toEqual({ bytes: 0 });
    expect(db.query("SELECT text,items FROM bot_harness_turns WHERE turn_id=?").get(old)).toEqual({
      text: "",
      items: "{}",
    });
    expect(db.query("SELECT input,checkpoint FROM bot_turns WHERE id=?").get(old)).toEqual({
      input: "",
      checkpoint: "[]",
    });
    expect(db.query("SELECT arguments,result FROM bot_tool_calls WHERE id=?").get(call)).toEqual({
      arguments: "{}",
      result: null,
    });
    expect(db.query("SELECT bot_turn_id FROM attachments WHERE id=?").get(upload)).toEqual({ bot_turn_id: null });
    expect(db.query("SELECT bot_turn_id FROM attachments WHERE id=?").get(foreignUpload)).toEqual({
      bot_turn_id: external,
    });

    const late = create(ThreadEventSchema, {
      threadId: bot,
      turnId: old,
      eventId: uuid(),
      journalSeq: 2n,
      body: { case: "itemDelta", value: { itemId: "r", field: ItemDeltaField.TEXT, chunk: "late reply" } },
    });

    await f.runtime.runPromise(
      BotStore.use((s) =>
        Effect.gen(function* () {
          expect(yield* s.harnessEvent(worker, "journal", late)).toBe(true);
          expect(yield* s.harnessCursors(worker, "journal")).toEqual([{ threadId: bot, lastSeq: 2n }]);

          const usage = create(ThreadEventSchema, {
            eventId: uuid(),
            turnId: old,
            threadId: bot,
            journalSeq: 3n,
            body: { case: "usageUpdated", value: { usage: { scope: UsageScope.TURN, inputTokens: 41n } } },
          });

          expect(yield* s.harnessEvent(worker, "journal", usage)).toBe(true);
          expect(yield* s.harnessEvent(worker, "journal", usage)).toBe(true);
          expect(
            db
              .query(
                `SELECT provider,model,requested_service_tier,totals->>'inputTokens' AS tokens FROM usage_counters WHERE bot_turn_id=?`,
              )
              .all(old),
          ).toEqual([
            { provider: "claude", model: "original-model", requested_service_tier: "priority", tokens: "41" },
          ]);
          const view = yield* s.conversation(owner, bot);
          expect(view.messages.map((m) => m.text)).toEqual(["New summary"]);
          expect(view.reminders.map((r) => r.prompt)).toEqual(["Check logs"]);
          yield* s.deliverRoutines(owner, new Date("2030-01-01T00:00:00Z"));
          const run = yield* s.claim(owner);
          expect(run?.routine_id).toBe(routine);
          expect((yield* s.memoryAccess(owner, run!)).skillAccess).toBe("manage");
        }),
      ),
    );
    expect(db.query("SELECT count(*) AS n FROM bot_harness_events WHERE turn_id=?").get(old)).toEqual({ n: 0 });
  } finally {
    await f.close();
  }
});

test("a changed or expired snapshot cannot purge a newer conversation or abort its retry", async () => {
  const f = fixture();
  const { db, owner, bot, reset } = f;

  try {
    const old = f.turn(bot, "Before revision");
    const first = await reset((s) => s.begin(owner, bot, "request"));
    await expect(reset((s) => s.page(f.foreign, first.resetId, ""))).rejects.toThrow("expired");
    db.query("UPDATE bot_messages SET text='Edited before commit' WHERE turn_id=?").run(old);
    await expect(reset((s) => s.commit(owner, first.resetId, "stale"))).rejects.toThrow("expired");
    const second = await reset((s) => s.begin(owner, bot, "request"));
    db.query("UPDATE bot_history_resets SET lease_until='2000-01-01T00:00:00.000000Z' WHERE id=?").run(second.resetId);
    const live = await reset((s) => s.begin(owner, bot, "request"));
    expect(live.resetId).not.toBe(second.resetId);
    await expect(reset((s) => s.renew(owner, second.resetId))).rejects.toThrow("expired");
    await reset((s) => s.abort(owner, second.resetId));
    expect((await reset((s) => s.page(owner, live.resetId, ""))).entries.join("")).toContain("Edited before commit");
    expect(await reset((s) => s.commit(owner, live.resetId, "Accepted"))).toBe("Accepted");
    f.turn(bot, "Next request");
    const next = await reset((s) => s.begin(owner, bot, "next"));
    expect((await reset((s) => s.page(owner, next.resetId, ""))).entries.join("")).toContain("Accepted");
    await reset((s) => s.commit(owner, next.resetId, "Current"));
    expect(await reset((s) => s.begin(owner, bot, "request"))).toEqual({
      completed: true,
      resetId: live.resetId,
      summary: "",
    });
    expect(db.query("SELECT text FROM bot_messages WHERE bot_id=?").all(bot)).toEqual([{ text: "Current" }]);
  } finally {
    await f.close();
  }
});

test("a retried private input retires the failed worker attempt that originally held its transcript", async () => {
  const f = fixture();
  const { db, owner, bot, reset } = f;

  try {
    const original = f.turn(bot, "Private release date");
    const worker = uuid();
    db.query("UPDATE bot_turns SET status='failed' WHERE id=?").run(original);
    db.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(?,'Worker',?,?)").run(
      worker,
      worker,
      owner,
    );
    db.query(
      "INSERT INTO worker_commands(id,worker_id,kind,payload,status,expires_at) VALUES(?,?,'runBotTurn',?,'failed','2030-01-01T00:00:00.000000Z')",
    ).run(original, worker, storedCommand);
    db.query(
      "INSERT INTO bot_harness_turns(turn_id,bot_id,command_id,worker_id,text,outcome) VALUES(?,?,?,?,'worker transcript',?)",
    ).run(original, bot, original, worker, TurnOutcome.FAILED);

    await f.runtime.runPromise(
      BotStore.use((s) =>
        Effect.gen(function* () {
          yield* s.retry(owner, bot);
          const retried = yield* s.claim(owner);
          expect(retried?.input).toBe("Private release date");
          yield* s.finish(retried!, "completed", "Confirmed");
        }),
      ),
    );

    const receipt = await reset((s) => s.begin(owner, bot, "retry"));
    expect((await reset((s) => s.page(owner, receipt.resetId, ""))).entries).toHaveLength(2);
    await reset((s) => s.commit(owner, receipt.resetId, "Private summary"));
    expect(db.query("SELECT length(payload) AS bytes FROM worker_commands WHERE id=?").get(original)).toEqual({
      bytes: 0,
    });
    expect(db.query("SELECT input,checkpoint FROM bot_turns WHERE id=?").get(original)).toEqual({
      input: "",
      checkpoint: "[]",
    });
  } finally {
    await f.close();
  }
});

test("snapshot pages keep a 64-bit cutoff ahead of concurrent messages and independent of later pages", async () => {
  const f = fixture();
  const { db, owner, bot, reset } = f;

  try {
    db.run("INSERT INTO sqlite_sequence(name,seq) VALUES('bot_messages',9007199254740992)");
    const old = f.turn(bot, "First decision");
    const notes = Array.from({ length: 69 }, (_, index) => "Decision " + index);

    const append = db.query(
      "INSERT INTO bot_messages(id,turn_id,bot_id,message_key,sender_id,recipient_id,text) VALUES(?,?,?,?,?,'user',?)",
    );

    db.transaction(() => {
      for (const note of notes) append.run(uuid(), old, bot, uuid(), bot, note);
    })();
    const receipt = await reset((s) => s.begin(owner, bot, "many"));
    const first = await reset((s) => s.page(owner, receipt.resetId, ""));
    expect(BigInt(first.next)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    await f.runtime.runPromise(BotStore.use((s) => s.enqueue(owner, bot, "After cutoff", "new")));
    const second = await reset((s) => s.page(owner, receipt.resetId, first.next));
    const last = await reset((s) => s.page(owner, receipt.resetId, second.next));
    expect(last.next).toBe("");
    expect([...first.entries, ...second.entries, ...last.entries].map((entry) => JSON.parse(entry).text)).toEqual([
      "First decision",
      ...notes,
    ]);
    await reset((s) => s.commit(owner, receipt.resetId, "Summary"));
    expect(db.query("SELECT text FROM bot_messages WHERE bot_id=? ORDER BY seq").all(bot)).toEqual([
      { text: "Summary" },
      { text: "After cutoff" },
    ]);
  } finally {
    await f.close();
  }
});
