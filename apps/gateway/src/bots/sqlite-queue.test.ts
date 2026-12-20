import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { bots, CommandSchema, ConnectorToolSchema, ItemDeltaField, ThreadEventSchema } from "@canopy/contracts";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { createSqliteSchema, createSqliteSchemaV3 } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { BotStore } from "./store.ts";
import { databaseNow } from "./storage.ts";
import { upgradeSqliteSchema } from "../../../../packages/db/src/sqlite-schema/upgrade.ts";
import { outboxStore } from "../store/outbox.ts";
import { storeHooks, storeHooksLayer } from "../store-hooks.ts";
import { pruneDatabase } from "../maintenance/prune.ts";

function open(file: string) {
  return ManagedRuntime.make(
    BotStore.layer(Buffer.alloc(32)).pipe(Layer.provide(storeHooksLayer), Layer.provideMerge(sqliteLayer(file))),
  );
}

test("SQLite delivers a follow-up question after the watching bot's approved answer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-question-"));
  const file = join(dir, "gateway.sqlite");
  const runtime = open(file);

  try {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    await runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        BotStore.use((store) =>
          Effect.gen(function* () {
            const owner = Bun.randomUUIDv7();
            const bot = Bun.randomUUIDv7();
            const otherBot = Bun.randomUUIDv7();
            const project = Bun.randomUUIDv7();
            const thread = Bun.randomUUIDv7();
            const turn = Bun.randomUUIDv7();
            const questionCall = Bun.randomUUIDv7();
            const steer = Bun.randomUUIDv7();
            const first = Bun.randomUUIDv7();
            const next = Bun.randomUUIDv7();

            yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${owner},'owner@example.test','Owner','user')`;
            yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
              VALUES(${bot},${owner},'watcher','{}','codex','native'),(${otherBot},${owner},'other','{}','codex','native')`;

            const callFromChat = (botId: string, name: string) =>
              Effect.gen(function* () {
                yield* store.enqueue(owner, botId, name, Bun.randomUUIDv7());
                const source = (yield* store.claim(owner))!;

                const call = yield* store.planCall(
                  source,
                  name,
                  { name, source: "platform", description: "", parameters: {} },
                  {},
                );

                yield* sql`UPDATE bot_tool_calls SET status='completed',result='{}' WHERE id=${call.id}`;
                yield* store.finish(source, "completed", "");

                return call.id;
              });

            const watch = yield* callFromChat(bot, "start_thread");
            const approved = yield* callFromChat(bot, "answer_interaction");
            const otherAnswer = yield* callFromChat(otherBot, "answer_interaction");

            yield* sql`INSERT INTO projects(id,name,slug,owner_user_id)
              VALUES(${project},'Reports','reports',${owner})`;
            yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,title,kind,runtime,provider)
              VALUES(${thread},${thread},${project},${owner},'Sample export','main','gateway','openai')`;
            yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,bot_call_id,hops,input,status,started_at,first_seq)
              VALUES(${turn},${thread},1,'bot',${watch},1,'{}','running',${databaseNow(sql)},1)`;
            yield* sql`INSERT INTO bot_thread_watches(call_id,bot_id,target_thread_id,target_turn_id,hops)
              VALUES(${watch},${bot},${thread},${turn},2)`;
            yield* sql`INSERT INTO agent_bus_calls(id,source_thread_id,source_turn_id,tool,arguments,hops)
              VALUES(${questionCall},${thread},${turn},'ask_user','{}',2)`;
            yield* sql`INSERT INTO turn_steers(id,thread_id,turn_id,input,status,agent_call_id,hops)
              VALUES(${steer},${thread},${turn},'{}','delivered',${questionCall},2)`;
            yield* sql`INSERT INTO interaction_requests
              (id,thread_id,turn_id,kind,tool_name,request,status,routed_to,question_call_id,question_wait,
                answered_by,answered_by_bot_id,answered_at,response,answer_delivery,answer_steer_id)
              VALUES(${first},${thread},${turn},'question','ask_user','{}','answered','human',${questionCall},false,
                ${owner},${otherBot},${databaseNow(sql)},${JSON.stringify({ botCallId: otherAnswer })},'delivered',${steer})`;
            yield* sql`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,request,routed_to)
              VALUES(${next},${thread},${turn},'question','{"question":"Which columns should I include?"}','human')`;

            const notices = () =>
              sql`SELECT bot_id, client_request_id, input FROM bot_turns
                WHERE client_request_id LIKE 'thread-question:%' OR client_request_id LIKE 'thread:%'
                ORDER BY client_request_id`;

            const ready = () => store.poll(owner, new Date());
            const deliver = () => store.deliver(owner);
            expect((yield* ready()).ready).toBe(false);
            yield* deliver();
            expect(yield* notices()).toEqual([]);

            yield* sql`UPDATE interaction_requests SET answered_by_bot_id=${bot},
              response=${JSON.stringify({ botCallId: approved })},answer_steer_id=NULL WHERE id=${first}`;
            expect((yield* ready()).ready).toBe(false);
            yield* deliver();
            expect(yield* notices()).toEqual([]);

            yield* sql`UPDATE interaction_requests SET answer_steer_id=${steer} WHERE id=${first}`;
            expect((yield* store.poll(Bun.randomUUIDv7(), new Date())).ready).toBe(false);
            // A full inference queue still needs to record the question and its receipt.
            expect((yield* store.poll(owner, new Date(), false)).ready).toBe(true);
            expect((yield* ready()).ready).toBe(true);
            yield* deliver();
            expect((yield* store.poll(owner, new Date(), false)).ready).toBe(false);
            expect((yield* ready()).ready).toBe(true);
            yield* deliver();

            const questionNotice = {
              bot_id: bot,
              client_request_id: `thread-question:${watch}:${next}`,
              input: expect.stringContaining(next),
            };

            expect(yield* notices()).toEqual([questionNotice]);

            yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
              VALUES(${thread},'result',${turn},'agent_message','completed',
                '{"agentMessage":{"text":"The sample export is ready."}}',2,2)`;
            yield* sql`UPDATE turns SET status='completed', last_seq=2, completed_at=${databaseNow(sql)} WHERE id=${turn}`;
            yield* deliver();
            yield* deliver();
            expect(yield* notices()).toEqual([
              questionNotice,
              {
                bot_id: bot,
                client_request_id: `thread:${watch}`,
                input: expect.stringContaining("The sample export is ready."),
              },
            ]);
          }),
        ),
      ),
    );
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SQLite bot drafts, replies and reactions use the owned bot UUID for mixed-case requests", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-draft-"));
  const file = join(dir, "gateway.sqlite");
  const runtime = open(file);
  const owner = "abcd0000-0000-4000-8000-000000000001";
  const bot = "dcba0000-0000-4000-8000-000000000002";
  const requested = bot.toUpperCase();

  try {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@test','Owner','user')").run(owner);
    db.query(
      "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
    ).run(bot, owner);
    await runtime.runPromise(
      BotStore.use((store) =>
        Effect.gen(function* () {
          const saved = yield* store.saveDraft(
            owner.toUpperCase(),
            create(bots.SaveBotDraftRequestSchema, {
              botId: requested,
              draft: { text: "Hello", clientRequestId: "Hello-Key" },
            }),
          );

          expect(saved).toMatchObject({ botId: bot, revision: 1n, clientRequestId: "Hello-Key" });
          expect(yield* store.draft(owner, bot)).toEqual(saved);

          const turnId = yield* store.enqueue(owner, requested, "Hello", saved.clientRequestId, {
            draftRevision: saved.revision,
          });

          expect((yield* store.draft(owner, requested)).text).toBe("");
          const turn = yield* store.claim(owner);
          expect(turn?.id).toBe(turnId);
          yield* store.finish(turn!, "completed", "Done");
          const chat = yield* store.conversation(owner, requested);
          const reply = chat.messages.find((m) => m.text === "Done")!;

          const reaction = yield* store.setUserMessageReaction(
            owner,
            create(bots.SetBotMessageReactionRequestSchema, {
              botId: requested,
              messageId: reply.id.toUpperCase(),
              emoji: "👍",
              active: true,
            }),
          );

          expect(reaction.changed).toBe(true);
          const next = yield* store.enqueue(owner, requested, "Next", "hello-key");
          expect(next).not.toBe(turnId);
          expect((yield* store.interrupt(owner, requested))?.turnId).toBe(next);
          expect((yield* store.conversation(owner, bot)).messages.at(-1)?.text).toBe("Stopped by you");
        }),
      ),
    );
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("independent SQLite gateways fence reclaimed bot work and preserve remote call outcomes on reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-queue-"));
  const file = join(dir, "gateway.sqlite");
  const owner = Bun.randomUUIDv7();
  const foreign = Bun.randomUUIDv7();
  const bot = Bun.randomUUIDv7();
  const first = open(file);
  const second = open(file);
  const restarted = open(file);

  try {
    {
      using db = new Database(file, { create: true });
      createSqliteSchema(db);
      db.query("INSERT INTO users(id,email,display_name,role) VALUES(?, 'owner@test', 'Owner','user')").run(owner);
      db.query(
        "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
      ).run(bot, owner);
      db.query("INSERT INTO sqlite_sequence(name,seq) VALUES('bot_messages',9007199254740992)").run();
    }

    const before = await first.runPromise(BotStore.use((store) => store.conversation(owner, bot, "")));
    expect(before.cursor).toMatch(/:chat:/);
    const turnId = await first.runPromise(BotStore.use((store) => store.enqueue(owner, bot, "Hello", "input")));
    expect(await first.runPromise(BotStore.use((store) => store.enqueue(owner, bot, "Hello", "input")))).toBe(turnId);
    expect(await first.runPromise(BotStore.use((store) => store.claim(foreign)))).toBeUndefined();
    await expect(
      second.runPromise(BotStore.use((store) => store.enqueue(foreign, bot, "Private", "other"))),
    ).rejects.toThrow("bot not found");

    const claimed = (
      await Promise.all([first, second].map((r) => r.runPromise(BotStore.use((store) => store.claim(owner)))))
    ).filter((turn) => turn !== undefined);

    expect(claimed.map((turn) => turn.id)).toEqual([turnId]);
    const original = claimed[0]!;
    expect(original.checkpoint).toEqual([]);
    const checkpoint = [{ role: "assistant" as const, text: "waiting for a tool" }];

    const call = await first.runPromise(
      BotStore.use((store) =>
        Effect.gen(function* () {
          const memory = yield* store.memoryAccess(owner, original);
          expect(memory.ownerInput).toBe(true);
          yield* store.checkpoint(original, checkpoint);

          const pending = yield* store.planCall(
            original,
            "call",
            { source: "mcp", name: "write", description: "", parameters: {} },
            { value: 1 },
          );

          yield* store.remoteStarted(original, pending);

          return pending;
        }),
      ),
    );

    await first.dispose();
    await second.dispose();
    await restarted.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE bot_turns SET lease_until='2000-01-01T00:00:00.000000Z' WHERE id=${turnId}`,
      ),
    );

    await restarted.runPromise(
      BotStore.use((store) =>
        Effect.gen(function* () {
          const turn = yield* store.claim(owner);
          expect(turn?.id).toBe(turnId);
          expect(turn?.checkpoint).toEqual(checkpoint);
          expect(turn?.lease_token).not.toBe(original.lease_token);
          expect(yield* store.heartbeat(original)).toBe(false);
          expect(yield* store.heartbeat(turn!)).toBe(true);
          const saved = yield* store.call(turn!, call.id);
          expect(saved.status).toBe("interrupted");
          expect(saved.result).toMatchObject({ error: expect.stringContaining("outcome unknown") });
          yield* store.finish(turn!, "completed", "Done");
          const chat = yield* store.conversation(owner, bot, before.cursor);
          expect(chat.delta).toBe(true);
          expect(chat.messages.map((m) => m.text)).toEqual(["Hello", "Done"]);
          expect(chat.messages.map((m) => m.seq)).toEqual([9007199254740993n, 9007199254740994n]);
          expect((yield* store.markRead(owner, bot, 9007199254740993n)).lastReadSeq).toBe(9007199254740993n);
          expect((yield* store.poll(owner, new Date())).ready).toBeFalsy();
          yield* store.deliver(owner);
          yield* store.deliverRoutines(owner, new Date());
        }),
      ),
    );
    await expect(
      restarted.runPromise(BotStore.use((store) => store.finish(original, "completed", "Duplicate"))),
    ).rejects.toThrow("bot lease lost");
  } finally {
    await Promise.all([first.dispose(), second.dispose(), restarted.dispose()]);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SQLite subscriptions deliver each owned event across batches despite a stored hourly limit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-trigger-"));
  const file = join(dir, "gateway.sqlite");
  const runtime = open(file);

  const owner = Bun.randomUUIDv7(),
    foreign = Bun.randomUUIDv7(),
    project = Bun.randomUUIDv7(),
    habit = Bun.randomUUIDv7();

  const ids = [owner, foreign].map((user) => ({ user, bot: Bun.randomUUIDv7(), trigger: Bun.randomUUIDv7() }));

  try {
    {
      using db = new Database(file, { create: true });
      createSqliteSchema(db);

      for (const row of ids) {
        db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?, 'Owner','user')").run(
          row.user,
          row.user + "@test",
        );
        db.query(
          "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
        ).run(row.bot, row.user);
        db.query(
          "INSERT INTO bot_routines(id,bot_id,title,instructions,schedule_text,hops,kind,event,filter) VALUES(?,?,'Review','Review the habit','',1,'trigger','habit.suggested',?)",
        ).run(
          row.trigger,
          row.bot,
          JSON.stringify({
            scope: { project: [project] },
            where: {},
            exclude_own: true,
            // An existing subscription saved with batching and hourly throttling.
            coalesce_seconds: 300,
            max_turns_per_hour: 1,
          }),
        );
        db.query(
          "INSERT INTO bot_trigger_scopes(trigger_id,owner_user_id,event,kind,ref_id) VALUES(?,?,'habit.suggested','project',?)",
        ).run(row.trigger, row.user, project);
      }

      db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','project')").run(project, owner);
      db.query(
        "INSERT INTO memory_habits(id,owner_user_id,project_id,habit_key,rule,state) VALUES(?,?,?,'a','rule','pending')",
      ).run(habit, owner, project);

      const events = db
        .query<{ owner_user_id: string; candidates: string }, []>(
          "SELECT owner_user_id,candidates FROM bot_trigger_events",
        )
        .all();

      expect(events.map((r) => r.owner_user_id)).toEqual([owner]);
      expect(JSON.parse(events[0]!.candidates)).toEqual([{ id: ids[0]!.trigger, revision: 1 }]);
    }

    await runtime.runPromise(
      BotStore.use((store) =>
        Effect.gen(function* () {
          const now = new Date();
          yield* store.deliverRoutines(owner, now);
          expect(yield* store.claim(foreign)).toBeUndefined();
          const turn = yield* store.claim(owner);
          expect(turn?.bot_id).toBe(ids[0]!.bot);
          expect(turn?.routine_id).toBe(ids[0]!.trigger);
          expect(turn?.input).toContain(habit);
          // More events arrive during this run than fit in one follow-up.
          const sql = yield* SqlClient.SqlClient;
          const pending = Array.from({ length: 51 }, () => Bun.randomUUIDv7());
          yield* sql.withTransaction(
            Effect.forEach(
              pending,
              (id) =>
                sql`INSERT INTO memory_habits(id,owner_user_id,project_id,habit_key,rule,state)
                VALUES(${id},${owner},${project},${id},'rule','pending')`,
            ),
          );
          yield* store.deliverRoutines(owner, now);
          expect((yield* store.poll(owner, now)).ready).toBe(false);
          // An older gateway delayed this open batch until its next hourly slot.
          const nextHour = new Date(now.getTime() + 3_600_000);

          const held = yield* sql`UPDATE bot_trigger_batches SET check_after=${nextHour}
            WHERE trigger_id=${ids[0]!.trigger} AND status='open' RETURNING matched`;

          expect(held).toEqual([{ matched: 50 }]);
          yield* store.finish(turn!, "completed", "");
          const delivered: string[] = [];

          for (const size of [50, 1]) {
            expect((yield* store.poll(owner, now)).ready).toBe(true);
            yield* store.deliverRoutines(owner, now);
            const next = yield* store.claim(owner);
            expect(next?.input).toContain(`Matched events: ${size}\n`);
            delivered.push(...pending.filter((id) => next!.input.includes(id)));
            yield* store.finish(next!, "completed", "");
          }

          expect(delivered.sort()).toEqual(pending.sort());
          expect(yield* store.claim(owner)).toBeUndefined();
        }),
      ),
    );
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SQLite bot command dispatch and journal replay stay bound to the owning worker", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-worker-"));
  const file = join(dir, "gateway.sqlite");
  const runtime = open(file);

  const owner = Bun.randomUUIDv7(),
    other = Bun.randomUUIDv7(),
    bot = Bun.randomUUIDv7();

  const worker = Bun.randomUUIDv7(),
    foreign = Bun.randomUUIDv7();

  try {
    {
      using db = new Database(file, { create: true });
      createSqliteSchema(db);

      for (const [user, id] of [
        [owner, worker],
        [other, foreign],
      ] as const) {
        db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?,'Owner','user')").run(user, user + "@test");
        db.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(?,'Worker',?,?)").run(id, id, user);
        db.query("INSERT INTO worker_connections(worker_id,instance_id,epoch) VALUES(?,'gateway',1)").run(id);
      }

      db.query(
        "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
      ).run(bot, owner);
    }

    const turn = await runtime.runPromise(
      BotStore.use((store) =>
        Effect.gen(function* () {
          yield* store.enqueue(owner, bot, "Hello", "input");

          return (yield* store.claim(owner))!;
        }),
      ),
    );

    const cmd = create(CommandSchema, {
      commandId: turn.id,
      kind: { case: "runBotTurn", value: { turnId: turn.id, botId: bot, tools: [{ name: "original" }] } },
    });

    await expect(runtime.runPromise(BotStore.use((s) => s.harnessCommand(turn, foreign, cmd)))).rejects.toThrow(
      "worker not found",
    );
    await runtime.runPromise(
      BotStore.use((s) =>
        Effect.gen(function* () {
          yield* s.harnessCommand(turn, worker.toUpperCase(), cmd);

          const changed = create(CommandSchema, {
            commandId: turn.id,
            kind: { case: "runBotTurn", value: { tools: [{ name: "changed" }] } },
          });

          expect(yield* s.harnessCommand(turn, worker, changed)).toEqual(cmd);
          yield* s.refuseBotCommand(cmd.commandId, foreign, 1n);
          expect(yield* s.harnessDispatchable(cmd.commandId, true)).toBe(true);
          expect(yield* s.harnessAuthorized(other, worker, bot, turn.id)).toBe(false);
          expect(yield* s.harnessAuthorized(owner, foreign, bot, turn.id)).toBe(false);

          const event = create(ThreadEventSchema, {
            eventId: Bun.randomUUIDv7(),
            threadId: bot,
            turnId: turn.id,
            journalSeq: 9007199254740993n,
            body: { case: "itemDelta", value: { itemId: "reply", field: ItemDeltaField.TEXT, chunk: "Once" } },
          });

          expect(yield* s.harnessEvent(foreign, "journal", event)).toBe(false);
          expect(yield* s.harnessCursors(foreign, "journal")).toEqual([]);
          expect(yield* s.harnessEvent(worker.toUpperCase(), "journal", event)).toBe(true);
          expect(yield* s.harnessEvent(worker, "journal", event)).toBe(true);
          expect((yield* s.harnessTurn(turn.id))?.text).toBe("Once");
          expect(yield* s.harnessCursors(worker, "journal")).toEqual([{ threadId: bot, lastSeq: 9007199254740993n }]);
        }),
      ),
    );
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bot view replay resolves a tool call's owner against the committing turn state", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-view-"));
  const file = join(dir, "gateway.sqlite");
  const runtime = open(file);

  const owner = Bun.randomUUIDv7(),
    bot = Bun.randomUUIDv7(),
    turn = Bun.randomUUIDv7();

  try {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@test','Owner','user')").run(owner);
    db.query(
      "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
    ).run(bot, owner);
    db.query("INSERT INTO bot_turns(id,bot_id,client_request_id,input) VALUES(?,?,'message','Read')").run(turn, bot);

    const previous = db
      .query<{ revision: number }, [string]>("SELECT revision FROM bot_view_clock WHERE owner_user_id=?")
      .get(owner)!.revision;

    await runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments) VALUES(${Bun.randomUUIDv7()},${turn},'test','{}','{}')`;
            yield* sql`DELETE FROM bot_tool_calls WHERE turn_id=${turn}`;
            yield* sql`DELETE FROM bot_turns WHERE id=${turn}`;
          }),
        ),
      ),
    );

    const changes = db
      .query<{ kind: string; entity_id: string }, [string, number]>(
        "SELECT kind,entity_id FROM bot_view_changes WHERE owner_user_id=? AND revision>? ORDER BY revision",
      )
      .all(owner, previous);

    expect(changes).toEqual([{ kind: "bot_turns", entity_id: turn }]);
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pending bot commands keep their ordered tool versions across SQLite upgrade, redelivery and pruning", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-outbox-"));
  const file = join(dir, "gateway.sqlite");
  const owner = Bun.randomUUIDv7();
  const worker = Bun.randomUUIDv7();
  const turn = "00000000-0000-4000-8000-000000000001";
  const oversized = "00000000-0000-4000-8000-000000000002";
  const next = Bun.randomUUIDv7();
  const tool = { name: "lookup", description: "ą".repeat(135_000), readOnly: true };
  const shared = create(ConnectorToolSchema, { name: "list", inputSchemaJson: '{"type":"object"}' });
  shared.$unknown = [{ no: 99, wireType: 0, data: Uint8Array.of(17) }];

  const original = create(CommandSchema, {
    commandId: turn,
    kind: { case: "runBotTurn", value: { tools: [tool, shared, tool], historyJson: "first" } },
  });

  const changed = create(CommandSchema, {
    commandId: next,
    kind: { case: "runBotTurn", value: { tools: [shared, { ...tool, description: "updated" }] } },
  });

  const wire = toBinary(CommandSchema, original);

  const oversizedWire = toBinary(
    CommandSchema,
    create(CommandSchema, {
      commandId: oversized,
      kind: { case: "runBotTurn", value: { tools: [tool, tool, tool, tool] } },
    }),
  );

  const runtime = open(file);

  try {
    {
      using db = new Database(file, { create: true });
      createSqliteSchemaV3(db);
      db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@test','Owner','user')").run(owner);
      db.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(?,'Worker',?,?)").run(
        worker,
        worker,
        owner,
      );
      db.query(`INSERT INTO worker_commands(id,worker_id,kind,payload,created_at,expires_at)
        VALUES(?,?,'runBotTurn',?,'2000-01-01T00:00:00.000000Z','9999-12-31T23:59:59.999000Z')`).run(
        turn,
        worker,
        wire,
      );
      db.query(`INSERT INTO worker_commands(id,worker_id,kind,status,payload,expires_at)
        VALUES(?,?,'runBotTurn','completed',?,'2000-01-01T00:00:00.000000Z')`).run(oversized, worker, oversizedWire);
      upgradeSqliteSchema(db);
    }

    await runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        Effect.gen(function* () {
          const outbox = outboxStore(sql, storeHooks.admitBotCommand);

          const put = (command: typeof changed) =>
            outbox.enqueueCommand({ workerId: worker, command, ttlSeconds: 86400 });

          yield* put(changed);
          // A retry can carry a newer catalog under the same ID.
          yield* put({ ...original, commandId: next });
          yield* sql`UPDATE worker_commands SET payload=payload WHERE id=${next}`;

          const replay = () =>
            outbox
              .pendingCommands(worker)
              .pipe(
                Effect.map((rows) =>
                  rows.map(({ command }) => Buffer.from(toBinary(CommandSchema, command)).equals(wire)),
                ),
              );

          expect(yield* replay()).toEqual([true]);
          yield* pruneDatabase(owner);
          // The page limit still uses the original wire size even when the inline row is now tiny.
          expect(yield* replay()).toEqual([true]);
          const page = yield* outbox.pendingCommands(worker, turn);
          expect(page.map((r) => r.command)).toEqual([changed]);
          expect(yield* sql`SELECT count(*) AS definitions FROM bot_tool_definitions`).toEqual([{ definitions: 3 }]);

          const [row] = yield* sql<{
            bytes: number;
          }>`SELECT length(payload) AS bytes FROM worker_commands WHERE id=${turn}`;

          expect(row?.bytes).toBeLessThan(128);

          // The next command exceeds the byte budget even alone. A later pass still converts it.
          const oversizedSize = () => sql`SELECT wire_size FROM bot_command_tool_storage WHERE command_id=${oversized}`;
          expect(yield* oversizedSize()).toEqual([{ wire_size: null }]);
          yield* sql`UPDATE database_maintenance SET next_run_at='2000-01-01T00:00:00.000000Z' WHERE owner_user_id=${owner}`;
          yield* pruneDatabase(owner);
          expect(yield* oversizedSize()).toEqual([{ wire_size: oversizedWire.length }]);
          yield* sql`DELETE FROM worker_commands WHERE id=${oversized}`;

          yield* sql`UPDATE worker_commands SET payload=x'' WHERE id=${turn}`;
          expect(yield* sql`SELECT count(*) AS definitions FROM bot_tool_definitions`).toEqual([{ definitions: 2 }]);
          expect((yield* outbox.pendingCommands(worker, turn))[0]?.command).toEqual(changed);
          yield* sql`DELETE FROM worker_commands WHERE id=${next}`;
          expect(yield* sql`SELECT count(*) AS definitions FROM bot_tool_definitions`).toEqual([{ definitions: 0 }]);
        }),
      ),
    );
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a private voice turn keeps both sides of the call once and fences its command on lease recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "canopy-bot-voice-"));
  const file = join(dir, "gateway.sqlite");
  const runtime = open(file);
  const owner = Bun.randomUUIDv7();
  const worker = Bun.randomUUIDv7();
  const bot = Bun.randomUUIDv7();
  const turnId = Bun.randomUUIDv7();

  try {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@test','Owner','user')").run(owner);
    db.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(?,'Worker',?,?)").run(
      worker,
      worker,
      owner,
    );
    db.query(
      "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create',?,'codex','native')",
    ).run(bot, owner, JSON.stringify({ provider: "PROVIDER_CODEX", providerInstance: "native", workerId: worker }));

    const enqueue = (user: string, id: string, signal = new AbortController().signal) =>
      runtime.runPromise(BotStore.use((store) => store.enqueueVoice(user, bot, worker, id, signal)));

    await expect(enqueue(Bun.randomUUIDv7(), turnId)).rejects.toThrow("bot not found");
    await expect(enqueue(owner, turnId, AbortSignal.abort())).rejects.toThrow("This call has ended");
    await enqueue(owner, turnId);
    await expect(enqueue(owner, Bun.randomUUIDv7())).rejects.toThrow("Wait for the bot to finish");

    const spoken = (role: string, text: string, journalSeq: bigint, id: string = turnId) =>
      create(ThreadEventSchema, {
        eventId: Bun.randomUUIDv7(),
        threadId: bot,
        turnId: id,
        journalSeq,
        body: { case: "notice", value: { code: "bot_voice_transcript", dataJson: JSON.stringify({ role, text }) } },
      });

    await runtime.runPromise(
      BotStore.use((s) =>
        Effect.gen(function* () {
          const call = (yield* s.claim(owner))!;
          expect(call.id).toBe(turnId);
          expect(yield* s.memoryAccess(owner, call)).toMatchObject({
            ownerInput: true,
            ownerAccess: true,
            messagingTurn: true,
          });
          yield* s.harnessCommand(
            call,
            worker,
            create(CommandSchema, {
              commandId: turnId,
              kind: { case: "runBotTurn", value: { botId: bot, turnId, voiceSessionId: Bun.randomUUIDv7() } },
            }),
          );
          const first = spoken("user", "What's next?", 1n);
          yield* s.harnessEvent(worker, "journal", first);
          yield* s.harnessEvent(worker, "journal", first);
          yield* s.harnessEvent(worker, "journal", spoken("assistant", "Send the draft.", 2n));
          const queued = yield* s.submitInput(owner, bot, "Keep going", "voice:ordinary", { steer: true });
          expect(queued.steer).toBeUndefined();

          yield* s.release(call);
          const recovered = (yield* s.claim(owner))!;
          expect(recovered.id).toBe(turnId);
          yield* s.finishVoice(recovered);
          expect(yield* s.harnessCommandFailure(turnId)).toEqual({ errorCode: "TURN_NOT_RUNNING" });
          yield* s.harnessEvent(worker, "journal", spoken("user", "Too late", 3n));

          const next = (yield* s.claim(owner))!;
          expect(next.id).toBe(queued.id);
          yield* s.harnessCommand(
            next,
            worker,
            create(CommandSchema, {
              commandId: next.id,
              kind: { case: "runBotTurn", value: { botId: bot, turnId: next.id } },
            }),
          );
          yield* s.harnessEvent(worker, "journal", spoken("user", "Not a voice turn", 4n, next.id));
          const timeline = yield* s.conversation(owner, bot);
          expect(timeline.messages.map((m) => [m.senderId, m.text])).toEqual([
            ["user", "Voice call"],
            ["user", "What's next?"],
            [bot, "Send the draft."],
            ["user", "Keep going"],
          ]);
          expect((yield* s.history(next)).map((m) => [m.role, m.text])).toEqual([
            ["user", "Voice call"],
            ["user", "What's next?"],
            ["assistant", "Send the draft."],
            ["user", "Keep going"],
          ]);
        }),
      ),
    );
  } finally {
    await runtime.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
