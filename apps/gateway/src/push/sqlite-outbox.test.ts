import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { threadBadgeCount } from "@canopy/domain/notification-badge";
import { notificationEvent } from "@canopy/domain/thread-notification";
import { tempDirs } from "@canopy/testing";
import {
  createSqliteSchema,
  createSqliteSchemaV15,
  createSqliteSchemaV37,
  createSqliteSchemaV41,
} from "../../../../packages/db/src/sqlite-schema/index.ts";
import { upgradeSqliteSchema } from "../../../../packages/db/src/sqlite-schema/upgrade.ts";
import { threadStore } from "../store/threads-store.ts";
import { toUiThread } from "../store/ui-mappers.ts";
import { readMobilePushBadge } from "./badge.ts";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { claimPushDismissals, settlePushDismissal } from "./dismissal-store.ts";
import { readPushPreview } from "./previews.ts";
import { claimPushJobs, resolveMobilePush, settlePushJob } from "./store.ts";
import { pushRegistration, setMobilePushSubscription } from "./subscriptions.ts";

test("a bot reply reaches its owner's phone once across SQLite claimers and is dismissed after the reply is read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canopy-push-"));
  const file = join(dir, "gateway.sqlite");
  const first = ManagedRuntime.make(sqliteLayer(file));
  const second = ManagedRuntime.make(sqliteLayer(file));
  const owner = crypto.randomUUID();
  const phone = crypto.randomUUID();
  const otherOwner = crypto.randomUUID();
  const otherPhone = crypto.randomUUID();
  const bot = crypto.randomUUID();
  const turn = crypto.randomUUID();
  const message = crypto.randomUUID();

  try {
    await bootstrapSqlite({ sqlitePath: file });
    const sql = await first.runPromise(SqlClient.SqlClient);
    await first.runPromise(
      Effect.gen(function* () {
        for (const [user, device] of [
          [owner, phone],
          [otherOwner, otherPhone],
        ] as const) {
          yield* sql`INSERT INTO users (id, email, display_name, role)
          VALUES (${user}, ${user + "@example.test"}, 'Owner', 'user')`;
          yield* sql`INSERT INTO mobile_devices (id, owner_user_id, name, platform, token_hash, pairing_version)
          VALUES (${device}, ${user}, 'Phone', 'ios', ${device.replaceAll("-", "").repeat(2)}, 2)`;
          yield* setMobilePushSubscription(user, device, pushRegistration(Buffer.alloc(32, 1), device, "preview"));
        }

        yield* sql`INSERT INTO bots (id, owner_user_id, client_request_id, configuration, provider, provider_instance)
        VALUES (${bot}, ${owner}, 'bot', '{}', 'codex', 'native')`;
        yield* sql`INSERT INTO bot_turns (id, bot_id, client_request_id, input) VALUES (${turn}, ${bot}, 'turn', 'question')`;
        yield* sql`INSERT INTO bot_messages (id, bot_id, turn_id, message_key, sender_id, recipient_id, text)
        VALUES (${crypto.randomUUID()}, ${bot}, ${turn}, 'input', 'user', ${bot}, 'question'),
               (${message}, ${bot}, ${turn}, 'answer', ${bot}, 'user', 'answer')`;
      }),
    );
    expect(await first.runPromise(sql`SELECT device_id, owner_user_id FROM mobile_push_outbox`)).toEqual([
      { device_id: phone, owner_user_id: owner },
    ]);

    expect(await second.runPromise(claimPushJobs(otherOwner, undefined))).toEqual([]);

    const concurrent = await Promise.all([
      first.runPromise(claimPushJobs(owner, undefined)),
      second.runPromise(claimPushJobs(owner, undefined)),
    ]);

    const jobs = concurrent.flat();
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    expect(job).toMatchObject({
      device_id: phone,
      destination_id: bot,
      event_kind: "message",
      event_id: message,
      attempts: 1,
    });
    await first.runPromise(settlePushJob(owner, job, { outcome: "accepted", ticketId: "ticket" }));
    expect(await first.runPromise(claimPushDismissals(owner, undefined))).toEqual([]);
    await first.runPromise(
      sql`UPDATE bots SET last_read_seq = (SELECT seq FROM bot_messages WHERE id = ${message}) WHERE id = ${bot}`,
    );

    const dismissals = await second.runPromise(claimPushDismissals(owner, undefined));
    expect(dismissals).toHaveLength(1);
    expect(dismissals[0]).toMatchObject({ device_id: phone, ids: [job.id] });
    await second.runPromise(settlePushDismissal(owner, dismissals[0]!, "sent"));

    const rows = await first.runPromise(
      sql<{
        marked: number;
        closed: number;
      }>`SELECT dismiss_at IS NOT NULL AS marked, dismissed_at IS NOT NULL AS closed
        FROM mobile_push_outbox WHERE id = ${job.id}`,
    );

    expect(rows).toEqual([{ marked: 0, closed: 1 }]);
  } finally {
    await first.dispose();
    await second.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

const directory = tempDirs();

function pairedOwner(db: Database) {
  const owner = crypto.randomUUID();
  const phone = crypto.randomUUID();
  const project = crypto.randomUUID();
  const thread = crypto.randomUUID();
  db.query("INSERT INTO users (id,email,display_name,role) VALUES (?,?,'Owner','user')").run(
    owner,
    `${owner}@example.test`,
  );
  db.query(`INSERT INTO mobile_devices(id,owner_user_id,name,platform,token_hash,pairing_version)
    VALUES (?,?,'Phone','ios',?,2)`).run(phone, owner, phone.replaceAll("-", "").repeat(2));
  db.query(`INSERT INTO mobile_push_subscriptions(device_id,registration_id,registration_hash,encrypted_token,encrypted_preview_key,expires_at)
    VALUES (?,?,x'01',x'02',x'03',strftime('%Y-%m-%dT%H:%M:%f000Z','now','+1 day'))`).run(phone, crypto.randomUUID());
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES (?,'Push','push',?)").run(project, owner);
  db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider)
    VALUES (?,?,?,?,'main','gateway','openai')`).run(thread, thread, project, owner);

  return { owner, phone, project, thread };
}

function pushThread(db: Database) {
  const { owner, thread } = pairedOwner(db);
  const bot = crypto.randomUUID();
  const botTurn = crypto.randomUUID();
  const botCall = crypto.randomUUID();
  db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
    VALUES (?,?,'bot','{}','codex','native')`).run(bot, owner);
  db.query("INSERT INTO bot_turns(id,bot_id,input,client_request_id) VALUES (?,?,'task','task')").run(botTurn, bot);
  db.query(`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
    VALUES (?,?,'start','{"source":"platform","name":"start_thread"}','{}','completed','{}')`).run(botCall, botTurn);
  db.query("INSERT INTO bot_started_threads(thread_id,bot_id) VALUES (?,?)").run(thread, bot);

  return { owner, thread, bot, botCall, botTurn };
}

function startResearch(db: Database, owner: string, project: string) {
  const run = crypto.randomUUID();
  db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json)
    VALUES (?,?,?,'running',0,?)`).run(
    owner,
    run,
    project,
    JSON.stringify({
      run: { id: run, config: { question: "**Compare** options for https://example.test/private" } },
    }),
  );

  return run;
}

test("upgrading preserves pending receipts and allows human requests but no results from execution threads", async () => {
  const file = join(directory("canopy-research-notices-"), "gateway.sqlite");
  using db = new Database(file, { create: true });
  createSqliteSchemaV41(db);
  const { owner, thread, project } = pairedOwner(db);
  const planner = crypto.randomUUID();
  db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
    VALUES (?,?,?,?,'main','gateway','openai','idle')`).run(planner, planner, project, owner);

  const send = db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
    VALUES (?,?,?,'user',?,?)`);

  const finish = db.query("UPDATE turns SET status='completed', last_seq=? WHERE id=?");
  const manual = '{"humanAuthored":true,"text":"Plan"}';
  const previous = crypto.randomUUID();
  send.run(previous, planner, 1, owner, manual);
  finish.run(2, previous);
  const receipt = db.query<{ id: string }, []>("SELECT id FROM mobile_push_outbox").get()!.id;
  const stale = crypto.randomUUID();
  send.run(stale, thread, 1, owner, manual);
  finish.run(1, stale);
  expect(db.query("SELECT id FROM mobile_push_outbox").all()).toHaveLength(2);

  upgradeSqliteSchema(db);
  const run = startResearch(db, owner, project);
  db.query(`INSERT INTO autoresearch_threads(owner_user_id,thread_id,run_id,role)
    VALUES (?,?,?,'researcher'),(?,?,NULL,'planner')`).run(owner, thread, run, owner, planner);
  db.query("UPDATE threads SET status='idle' WHERE id=?").run(thread);
  const runtime = ManagedRuntime.make(sqliteLayer(file, { existing: true }));

  try {
    const store = threadStore(await runtime.runPromise(SqlClient.SqlClient));
    const read = async (id: string) => toUiThread(await runtime.runPromise(store.thread(id, false, true)));
    const old = await runtime.runPromise(claimPushJobs(owner, undefined));
    expect(old.map((job) => job.id)).toEqual([receipt]);
    const planned = await read(planner);
    const next = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    db.query(`INSERT INTO autoresearch_plans(owner_user_id,id,thread_id,config_json)
      VALUES (?,?,?,?)`).run(
      owner,
      crypto.randomUUID(),
      planner,
      JSON.stringify({ requestId, input: { message: "Plan" } }),
    );
    db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,client_request_id)
      VALUES (?,?,2,'user',?,'{"text":"Generated plan prompt"}',?)`).run(next, planner, owner, requestId);
    finish.run(3, next);
    expect(notificationEvent(planned, await read(planner))).toBe("completed");
    expect(await runtime.runPromise(claimPushJobs(owner, undefined))).toMatchObject([{ event_id: next }]);
    const unrelated = crypto.randomUUID();
    send.run(unrelated, planner, 3, owner, "{}");
    finish.run(4, unrelated);
    expect(await runtime.runPromise(claimPushJobs(owner, undefined))).toEqual([]);
    db.query("INSERT INTO thread_reads(thread_id,user_id,seen_seq) VALUES (?,?,4)").run(planner, owner);

    const initial = await read(thread);
    const turn = crypto.randomUUID();
    send.run(turn, thread, 2, owner, "{}");

    const ask = db.query(`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,routed_to,request)
      VALUES (?,?,?,?,'human','{"question":"Continue?"}')`);

    for (const [kind, event] of [
      ["permission", "approval"],
      ["question", "answer"],
    ] as const) {
      const request = crypto.randomUUID();
      ask.run(request, thread, turn, kind);
      const waiting = await read(thread);
      expect(notificationEvent(initial, waiting)).toBe(event);
      expect(threadBadgeCount(new Map([[thread, waiting]]))).toBe(1);
      expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(1);
      const jobs = await runtime.runPromise(claimPushJobs(owner, undefined));
      expect(jobs).toMatchObject([{ event_kind: "interaction", event_id: request, destination_id: thread }]);
      expect((await runtime.runPromise(readPushPreview(owner, jobs[0]!)))?.body).toContain(
        kind === "permission" ? "Needs your approval" : "Needs your answer",
      );
      db.query(`UPDATE interaction_requests SET status='cancelled',answered_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
        WHERE id=?`).run(request);
    }

    finish.run(2, turn);
    const direct = crypto.randomUUID();
    send.run(direct, thread, 3, owner, manual);
    db.query("UPDATE turns SET status='failed',last_seq=3,error='Failure' WHERE id=?").run(direct);
    db.query("UPDATE threads SET last_seq=3 WHERE id=?").run(thread);
    const done = await read(thread);
    expect(done).toMatchObject({ autoresearchId: run, noticePreview: "", noticeResultSeq: 0n, unseenResult: "" });
    expect(notificationEvent(initial, done)).toBeUndefined();
    expect(threadBadgeCount(new Map([[thread, done]]))).toBe(0);
    expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(0);
    expect(
      db.query("SELECT event_id FROM mobile_push_outbox WHERE destination_id=? AND event_kind='turn'").all(thread),
    ).toEqual([{ event_id: stale }]);

    db.query("UPDATE autoresearch_runs SET status='completed' WHERE id=?").run(run);
    db.query("DELETE FROM autoresearch_runs WHERE id=?").run(run);
    const detached = await read(thread);
    expect(detached).toMatchObject({ autoresearchId: "", unseenResult: "failed" });
    expect(notificationEvent(done, detached)).toBeUndefined();
  } finally {
    await runtime.dispose();
  }
});

test("a terminal research transition sends one owner-only run push and deletion withdraws it", async () => {
  const file = join(directory("canopy-research-push-"), "gateway.sqlite");
  using db = new Database(file, { create: true });
  createSqliteSchema(db);
  const { owner, project, phone } = pairedOwner(db);
  const other = pairedOwner(db);
  const runtime = ManagedRuntime.make(sqliteLayer(file, { existing: true }));

  try {
    const setStatus = db.query("UPDATE autoresearch_runs SET status=? WHERE id=?");

    for (const status of ["completed", "stopped", "failed"]) {
      const run = startResearch(db, owner, project);
      setStatus.run("paused", run);
      expect(await runtime.runPromise(claimPushJobs(owner, undefined))).toEqual([]);
      setStatus.run(status, run);
      setStatus.run(status, run);
      const jobs = await runtime.runPromise(claimPushJobs(owner, undefined));
      expect(jobs).toMatchObject([{ event_kind: "autoresearch", destination_id: run, device_id: phone }]);
      const job = jobs[0]!;
      expect(await runtime.runPromise(readPushPreview(owner, job))).toEqual({
        title: `Research ${status}`,
        body: "Compare options for example.test",
      });
      expect(await runtime.runPromise(resolveMobilePush(other.owner, other.phone, job.id))).toBeUndefined();
      expect(await runtime.runPromise(resolveMobilePush(owner, phone, job.id))).toEqual({
        event_kind: "autoresearch",
        destination_id: run,
      });
      await runtime.runPromise(settlePushJob(owner, job, { outcome: "accepted", ticketId: "ticket" }));
      db.query("DELETE FROM autoresearch_runs WHERE id=?").run(run);
      expect(await runtime.runPromise(resolveMobilePush(owner, phone, job.id))).toBeUndefined();
      expect(await runtime.runPromise(claimPushDismissals(owner, undefined))).toMatchObject([{ ids: [job.id] }]);
    }

    db.query(`INSERT INTO user_settings(user_id,settings,version) VALUES (?,'{"modules":{"enabled":["bots"]}}',1)`).run(
      owner,
    );
    setStatus.run("completed", startResearch(db, owner, project));
    db.query("DELETE FROM user_settings WHERE user_id=?").run(owner);
    expect(db.query("SELECT device_id FROM mobile_push_outbox").all()).toEqual([
      { device_id: phone },
      { device_id: phone },
      { device_id: phone },
    ]);

    const removed = startResearch(db, owner, project);
    setStatus.run("completed", removed);
    db.query("DELETE FROM autoresearch_runs WHERE id=?").run(removed);
    expect(await runtime.runPromise(claimPushJobs(owner, undefined))).toEqual([]);
  } finally {
    await runtime.dispose();
  }
});

test("upgrading suppresses queued bot pushes and admits only eligible events in the same thread", async () => {
  const file = join(directory("canopy-push-upgrade-"), "gateway.sqlite");
  using db = new Database(file, { create: true });
  createSqliteSchemaV15(db);
  const { owner, thread, bot, botCall } = pushThread(db);
  const localTurn = crypto.randomUUID();

  const insertBotTurn = db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,bot_call_id,hops,input)
    VALUES (?,?,?,'bot',?,1,'{}')`);

  const finish = db.query("UPDATE turns SET status='completed', last_seq=? WHERE id=?");

  const request = db.query(`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,routed_to,request)
    VALUES (?,?,?,'question','human','{}')`);

  const events = () =>
    db
      .query<{ event_id: string }, []>("SELECT event_id FROM mobile_push_outbox")
      .all()
      .map((row) => row.event_id)
      .sort();

  const oldQuestion = crypto.randomUUID();

  insertBotTurn.run(localTurn, thread, 1, botCall);
  request.run(oldQuestion, thread, localTurn);
  finish.run(2, localTurn);
  expect(events()).toEqual([localTurn, oldQuestion].sort());

  upgradeSqliteSchema(db);
  const runtime = ManagedRuntime.make(sqliteLayer(file, { existing: true }));

  try {
    expect(await runtime.runPromise(claimPushJobs(owner, undefined))).toEqual([]);
    expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(0);
    const newLocal = crypto.randomUUID();
    insertBotTurn.run(newLocal, thread, 2, botCall);
    request.run(crypto.randomUUID(), thread, newLocal);
    finish.run(3, newLocal);

    const linked = db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,linked_call_id,hops,input)
      VALUES (?,?,?,'linked_agent',?,1,?)`);

    const linkedTurn = crypto.randomUUID();
    linked.run(linkedTurn, thread, 3, crypto.randomUUID(), JSON.stringify({ sender: { botId: bot } }));
    request.run(crypto.randomUUID(), thread, linkedTurn);
    finish.run(4, linkedTurn);

    const legacy = crypto.randomUUID();
    const legacyCall = crypto.randomUUID();
    linked.run(legacy, thread, 4, legacyCall, "{}");
    db.query(`INSERT INTO computer_agent_calls(owner_user_id,peer_node_id,call_id,direction,actor_id,actor_kind,target_id,target_kind,target_turn_id,operation,hops)
      VALUES (?,'peer',?,'incoming',?,'bot',?,'thread',?,'send',1)`).run(owner, legacyCall, bot, thread, legacy);
    finish.run(5, legacy);
    expect(events()).toEqual([localTurn, oldQuestion].sort());
    expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(0);

    const user = crypto.randomUUID();
    const userQuestion = crypto.randomUUID();
    db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
      VALUES (?,?,5,'user',?,'{"humanAuthored":true,"text":"help"}')`).run(user, thread, owner);
    request.run(userQuestion, thread, user);
    expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(1);
    db.query(`UPDATE interaction_requests SET status='cancelled',answered_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
      WHERE id=?`).run(userQuestion);
    expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(0);
    finish.run(6, user);
    const linkedThreadTurn = crypto.randomUUID();
    linked.run(
      linkedThreadTurn,
      thread,
      6,
      crypto.randomUUID(),
      JSON.stringify({ sender: { threadId: crypto.randomUUID() } }),
    );
    finish.run(7, linkedThreadTurn);

    const jobs = await runtime.runPromise(claimPushJobs(owner, undefined));
    expect(events()).not.toContain(linkedThreadTurn);
    expect(jobs.map((job) => job.event_id).sort()).toEqual([user, userQuestion].sort());
    expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(1);

    const questionCall = crypto.randomUUID();
    const answerTurn = crypto.randomUUID();
    db.query(`INSERT INTO agent_bus_calls(id,source_thread_id,source_turn_id,tool,arguments,hops)
      VALUES (?,?,?,'ask_user','{}',1)`).run(questionCall, thread, user);
    db.query(`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,tool_name,request,status,routed_to,
      question_call_id,question_wait,answered_by,answered_by_bot_id,answered_at)
      VALUES (?,?,?,'question','ask_user','{}','answered','human',?,false,?,?,strftime('%Y-%m-%dT%H:%M:%f000Z','now'))`).run(
      crypto.randomUUID(),
      thread,
      user,
      questionCall,
      owner,
      bot,
    );
    db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,agent_call_id,hops,input)
      VALUES (?,?,7,'agent_bus',?,1,'{}')`).run(answerTurn, thread, questionCall);
    finish.run(8, answerTurn);
    expect(events()).not.toContain(answerTurn);
    expect(await runtime.runPromise(readMobilePushBadge(owner))).toBe(0);
  } finally {
    await runtime.dispose();
  }
});

test("push requires a message in the receiving turn, including jobs queued before the upgrade", async () => {
  const file = join(directory("canopy-owner-push-"), "gateway.sqlite");
  using db = new Database(file, { create: true });
  createSqliteSchemaV37(db);
  const { owner, thread, bot, botTurn, botCall } = pushThread(db);
  const source = crypto.randomUUID();
  const user = crypto.randomUUID();
  db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider)
    SELECT ?,?,project_id,owner_user_id,'main','gateway','openai' FROM threads WHERE id=?`).run(source, source, thread);
  db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
    VALUES (?,?,1,'user',?,'{"humanAuthored":true,"text":"First task"}')`).run(user, source, owner);

  const delegate = (ordinal: number) => {
    const call = crypto.randomUUID();
    const turn = crypto.randomUUID();
    db.query(`INSERT INTO agent_bus_calls(id,source_thread_id,source_turn_id,target_thread_id,tool,arguments,hops)
      VALUES (?,?,?,?,'send_message','{}',1)`).run(call, source, user, thread);
    db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,agent_call_id,hops,input)
      VALUES (?,?,?,'agent_bus',?,1,'{}')`).run(turn, thread, ordinal, call);

    return turn;
  };

  const finish = db.query("UPDATE turns SET status='completed', last_seq=? WHERE id=?");

  const ask = db.query(`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,routed_to,request)
    VALUES (?,?,?,'question','human','{}')`);

  const message = db.query(`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text)
    VALUES (?,?,?,?,?,?,'Message')`);

  const approve = db.query(
    `INSERT INTO bot_approvals(id,bot_id,turn_id,kind,prompt) VALUES (?,?,?,'approval','Proceed?')`,
  );

  const queued = () => db.query("SELECT count(*) FROM mobile_push_outbox").values()[0]![0];
  const old = delegate(1);
  ask.run(crypto.randomUUID(), thread, old);
  finish.run(2, old);
  message.run(crypto.randomUUID(), bot, botTurn, "input", thread, bot);
  message.run(crypto.randomUUID(), bot, botTurn, "answer", bot, "user");
  approve.run(botCall, bot, botTurn);
  expect(queued()).toBe(4);

  upgradeSqliteSchema(db);
  const runtime = ManagedRuntime.make(sqliteLayer(file, { existing: true }));

  try {
    expect(await runtime.runPromise(claimPushJobs(owner, undefined))).toEqual([]);
    const current = delegate(2);
    const steer = crypto.randomUUID();
    db.query(`INSERT INTO turn_steers(id,thread_id,turn_id,input,author_user_id,status)
      VALUES (?,?,?,'{"humanAuthored":true,"text":"Check this too"}',?,'accepted')`).run(steer, thread, current, owner);
    ask.run(crypto.randomUUID(), thread, current);
    ask.run(crypto.randomUUID(), thread, null);
    db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
      VALUES (?,?,4,'user',?,'{"text":"Automated task"}')`).run(crypto.randomUUID(), thread, owner);
    db.query("UPDATE turns SET status='failed' WHERE thread_id=? AND ordinal=4").run(thread);
    expect(queued()).toBe(4);

    const question = crypto.randomUUID();
    db.query("UPDATE turn_steers SET status='delivered',delivered_seq=3 WHERE id=?").run(steer);
    ask.run(question, thread, current);
    finish.run(4, current);
    const direct = crypto.randomUUID();
    const card = crypto.randomUUID();
    db.query("INSERT INTO bot_turns(id,bot_id,input,client_request_id) VALUES (?,?,'Message','owner')").run(
      direct,
      bot,
    );
    message.run(crypto.randomUUID(), bot, direct, "input", "user", bot);
    db.query(`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments)
      VALUES (?,?,'request','{}','{}')`).run(card, direct);
    approve.run(card, bot, direct);

    // Activity from the delegated turn stays quiet even after a direct message to this bot.
    const delegatedCard = crypto.randomUUID();
    db.query(`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments)
      VALUES (?,?,'confirm','{}','{}')`).run(delegatedCard, botTurn);
    approve.run(delegatedCard, bot, botTurn);
    message.run(crypto.randomUUID(), bot, botTurn, "follow-up", bot, "user");
    const reply = crypto.randomUUID();
    db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
      VALUES (?,?,5,'user',?,'{"ownerSubmitted":true,"text":"Suggested reply"}')`).run(reply, thread, owner);
    finish.run(5, reply);
    expect(queued()).toBe(8);
    const jobs = await runtime.runPromise(claimPushJobs(owner, undefined));
    expect(jobs.map((job) => job.event_id).sort()).toEqual([current, question, card, reply].sort());
  } finally {
    await runtime.dispose();
  }
});
