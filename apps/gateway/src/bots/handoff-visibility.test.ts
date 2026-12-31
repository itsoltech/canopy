import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { bots, Provider } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { dockerAvailable, startPostgres } from "@canopy/db/testing";
import { tempDir } from "@canopy/testing";
import { Effect, Layer } from "effect";
import { storeHooksLayer } from "../store-hooks.ts";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { handoffStore } from "./handoffs.ts";
import { canReportBotTurn } from "./report-origin.ts";
import { databaseNow, isSqlite } from "./storage.ts";
import { BotStore } from "./store.ts";
import { deliverySources, pendingThreadQuestions } from "./thread-questions.ts";
import { hasThreadNotice, readWatchCompletions } from "./watch-completion.ts";

function channelInput(sql: SqlClient.SqlClient, route: string, bot: string, text: string) {
  return Effect.gen(function* () {
    const conversation = crypto.randomUUID(),
      input = crypto.randomUUID(),
      turn = crypto.randomUUID(),
      call = crypto.randomUUID();

    yield* sql`INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until)
      VALUES(${conversation},${route},'room',${input},${databaseNow(sql)})`;
    yield* sql`INSERT INTO bot_turns(id,bot_id,input,client_request_id,status,conversation_id)
      VALUES(${turn},${bot},${text},${"messenger:" + input},'completed',${conversation})`;
    yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text)
      VALUES(${crypto.randomUUID()},${bot},${turn},'input','channel',${bot},${text})`;
    yield* sql`INSERT INTO bot_channel_inputs(id,conversation_id,turn_id,text,status)
      VALUES(${input},${conversation},${turn},${text},'applied')`;
    yield* sql`INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,provider_timestamp,received_at,state,input_id)
      VALUES(${conversation},'1','1','member',${text},'1',${databaseNow(sql)},'consumed',${input})`;
    yield* sql`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
      VALUES(${call},${turn},'start','{"source":"platform","name":"start_thread"}','{}','completed','{}')`;

    return { conversation, call, input, text };
  });
}

function checkWatchdogBatch(sql: SqlClient.SqlClient, owner: string, thread: string, turn: string) {
  return Effect.gen(function* () {
    const steer = crypto.randomUUID();
    const earlier = crypto.randomUUID();

    const report = () =>
      sql`SELECT 1 WHERE ${canReportBotTurn(sql, sql`${thread}`, sql`${turn}`, { requireSingleOrigin: true })}`;

    yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,status,last_seq)
      VALUES(${earlier},${thread},1,'user',${owner},'{}','completed',1)`;
    yield* sql`INSERT INTO turn_steers(id,thread_id,turn_id,input,status,background_note)
      VALUES(${steer},${thread},${turn},'{"sourceKind":"watchdog"}','accepted',true)`;
    expect(yield* report()).toHaveLength(0);

    for (const kind of ["command", "task"]) {
      const call = crypto.randomUUID();
      const watchdog = crypto.randomUUID();
      yield* sql`INSERT INTO agent_bus_calls(id,source_thread_id,source_turn_id,tool,arguments,status,result,completed_at)
        VALUES(${call},${thread},${turn},'create_watchdog','{}','completed',json_object('watchdog_id',${watchdog}),${databaseNow(sql)})`;
      yield* sql`INSERT INTO process_watchdogs(id,owner_user_id,thread_id,call_id,target_kind,target_task_id,trigger_on,hops,expires_at)
        VALUES(${watchdog},${owner},${thread},${call},${kind},${kind === "task" ? "build" : null},'["exit"]',1,${databaseNow(sql)})`;
      yield* sql`INSERT INTO process_watchdog_notes(id,watchdog_id,thread_id,steer_id,status,body,hops)
        VALUES(${crypto.randomUUID()},${watchdog},${thread},${steer},'steering','{}',1)`;
    }

    // Both watches were created here, but the monitored task can belong to a different audience.
    yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES(${thread},'build',${earlier},'background_task','completed','{}',1,1)`;
    expect(yield* report()).toHaveLength(0);
    yield* sql`UPDATE thread_items SET turn_id=${turn} WHERE thread_id=${thread} AND item_id='build'`;
    expect(yield* report()).toHaveLength(1);
    // One older watch must block the whole batch even alongside a valid note.
    yield* sql`UPDATE agent_bus_calls SET source_turn_id=${earlier} WHERE id IN
      (SELECT call_id FROM process_watchdogs WHERE thread_id=${thread} AND target_kind='command')`;
    expect(yield* report()).toHaveLength(0);
    yield* sql`UPDATE turn_steers SET status='dropped' WHERE id=${steer}`;
  });
}

const checkVisibility = SqlClient.SqlClient.use((sql) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const owner = crypto.randomUUID(),
        otherOwner = crypto.randomUUID(),
        bot = crypto.randomUUID(),
        account = crypto.randomUUID(),
        route = crypto.randomUUID();

      yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${owner},'member@example.test','Owner','user')`;
      yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
    VALUES(${bot},${owner},'bot','{}','codex','native')`;
      yield* sql`INSERT INTO messenger_accounts(id,owner_user_id,name,external_id,credentials) VALUES(${account},${owner},'Accounts','workspace',${new Uint8Array()})`;
      yield* sql`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids,channel_context)
    VALUES(${route},${owner},${bot},${account},${isSqlite(sql) ? sql`'["room"]'` : sql`ARRAY['room']`},${isSqlite(sql) ? sql`'["member"]'` : sql`ARRAY['member']`},false)`;
      const first = yield* channelInput(sql, route, bot, "Collect the approved minutes");
      const second = yield* channelInput(sql, route, bot, "Update the next meeting date");

      const project = crypto.randomUUID(),
        thread = crypto.randomUUID(),
        turn = crypto.randomUUID();

      yield* sql`INSERT INTO projects(id,name,slug,owner_user_id) VALUES(${project},'Reports','reports',${owner})`;
      yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider)
    VALUES(${thread},${thread},${project},${owner},'main','gateway','openai')`;
      yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,bot_call_id,hops,input) VALUES(${turn},${thread},2,'bot',${first.call},1,'{}')`;
      yield* sql`INSERT INTO turn_steers(id,thread_id,turn_id,input,status,bot_call_id) VALUES(${crypto.randomUUID()},${thread},${turn},'{}','accepted',${second.call})`;

      const report = () =>
        sql`SELECT 1 WHERE ${canReportBotTurn(sql, sql`${thread}`, sql`${turn}`, { requireSingleOrigin: true })}`;

      expect(yield* report()).toHaveLength(1);

      if (isSqlite(sql)) yield* checkWatchdogBatch(sql, owner, thread, turn);
      // A platform note without a matching CI delivery cannot inherit the conversation from its label.
      const note = crypto.randomUUID();
      yield* sql`INSERT INTO turn_steers(id,thread_id,turn_id,input,status,background_note)
        VALUES(${note},${thread},${turn},'{"sourceKind":"pr_checks"}','accepted',true)`;
      expect(yield* report()).toHaveLength(0);
      yield* sql`UPDATE turn_steers SET status='dropped' WHERE id=${note}`;
      expect(yield* report()).toHaveLength(1);
      yield* sql`UPDATE bot_tool_calls SET result='{"completion":"unavailable"}' WHERE id=${second.call}`;
      expect(yield* report()).toHaveLength(0);
      yield* sql`UPDATE bot_tool_calls SET result='{}' WHERE id=${second.call}`;

      const handoff = handoffStore(sql);

      const old = create(bots.BotConfigurationSchema, {
        provider: Provider.CODEX,
        providerInstance: "native",
        model: "old",
      });

      yield* handoff.enqueue(bot, old, { ...old, model: "next" }, true);

      const store = yield* BotStore;
      expect(yield* store.claim(otherOwner)).toBeUndefined();
      const job = yield* store.claim(owner);

      expect(job?.status).toBe("running");
      expect(job?.handoff_configuration).toMatchObject({ model: "old" });
      const authorized = yield* store.handoffFallback(job!);
      expect(authorized).toContain(first.text);
      expect(authorized).toContain(second.text);

      yield* sql`INSERT INTO bot_thread_watches(call_id,bot_id,target_thread_id,target_turn_id,hops,delivered)
    VALUES(${first.call},${bot},${thread},${turn},2,true),(${second.call},${bot},${thread},${turn},2,false)`;
      const question = crypto.randomUUID();
      yield* sql`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,request,routed_to) VALUES(${question},${thread},${turn},'question','{}','human')`;

      const questions = () =>
        sql<{ id: string }>`SELECT q.id ${pendingThreadQuestions(sql)} AND b.owner_user_id=${owner}`;

      const permission = crypto.randomUUID();
      yield* sql`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,request,routed_to) VALUES(${permission},${thread},${turn},'permission','{}','human')`;
      // Both calls share an audience, but only the initiating call can wake for a permission.
      expect(yield* questions()).toEqual([{ id: question }]);
      yield* sql`UPDATE bot_thread_watches SET delivered=false WHERE call_id=${first.call}`;
      expect(yield* sql`SELECT w.call_id ${pendingThreadQuestions(sql)} AND q.id=${permission}`).toEqual([
        { call_id: first.call },
      ]);
      yield* sql`UPDATE bot_thread_watches SET delivered=true WHERE call_id=${first.call}`;
      yield* sql`INSERT INTO bot_turns(id,bot_id,input,client_request_id,hops,conversation_id)
    VALUES(${crypto.randomUUID()},${bot},'Work ended',${"thread:" + first.call},2,${first.conversation})`;

      const notice = () =>
        Effect.gen(function* () {
          const sources = yield* deliverySources(sql, [second.call]);
          const source = sources.get(second.call)!;

          return { shared: source.shared, alreadyReported: yield* hasThreadNotice(sql, bot, turn, source) };
        });

      expect(yield* notice()).toEqual({ shared: true, alreadyReported: true });

      yield* sql`UPDATE turns SET status='completed', first_seq=1, last_seq=2, completed_at=${databaseNow(sql)} WHERE id=${turn}`;
      yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
        VALUES(${thread},'task',${turn},'background_task','in_progress','{"backgroundTask":{"providerRunId":"run"}}',1,2)`;

      const completions = (userId: string) =>
        readWatchCompletions(sql, userId).pipe(
          Effect.map((rows) => rows.map((row) => ({ call: row.call_id, pending: row.check_at !== null }))),
        );

      expect(yield* completions(otherOwner)).toEqual([]);
      expect(yield* completions(owner)).toEqual([{ call: second.call, pending: true }]);
      yield* sql`UPDATE bot_channel_messages SET deleted=true WHERE input_id=${second.input}`;
      expect(yield* report()).toHaveLength(0);
      expect(yield* notice()).toEqual({ shared: false, alreadyReported: false });
      expect(yield* questions()).toEqual([]);
      expect(yield* completions(owner)).toEqual([{ call: second.call, pending: false }]);
      const withdrawn = yield* store.handoffFallback(job!);
      expect(withdrawn).toContain(first.text);
      expect(withdrawn).not.toContain(second.text);
    }),
  ),
).pipe(Effect.provide(BotStore.layer(Buffer.alloc(32)).pipe(Layer.provide(storeHooksLayer))));

test("SQLite handoffs and thread reports follow the active audience across two messenger conversations", async () => {
  const file = join(tempDir("canopy-handoff-audience-"), "gateway.sqlite");
  {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
  }

  await Effect.runPromise(checkVisibility.pipe(Effect.provide(sqliteLayer(file, { existing: true }))));
});

test.skipIf(!dockerAvailable)(
  "PostgreSQL handoffs and thread reports follow the same audience across conversations",
  async () => {
    const pg = await startPostgres({ migrated: true });

    try {
      await Effect.runPromise(checkVisibility.pipe(Effect.provide(pg.layer)));
    } finally {
      await pg.stop();
    }
  },
);
