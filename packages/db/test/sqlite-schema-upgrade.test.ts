import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import {
  assertStorageColumnLayout,
  createSqliteSchema,
  createSqliteSchemaV1,
  createSqliteSchemaV5,
  createSqliteSchemaV6,
  createSqliteSchemaV7,
  createSqliteSchemaV8,
  createSqliteSchemaV16,
  createSqliteSchemaV17,
  createSqliteSchemaV18,
  createSqliteSchemaV19,
  createSqliteSchemaV20,
  createSqliteSchemaV21,
  createSqliteSchemaV22,
  createSqliteSchemaV23,
  createSqliteSchemaV24,
  createSqliteSchemaV25,
  createSqliteSchemaV26,
  createSqliteSchemaV27,
  createSqliteSchemaV28,
  createSqliteSchemaV29,
  createSqliteSchemaV30,
  createSqliteSchemaV31,
  createSqliteSchemaV42,
  createSqliteSchemaV43,
  SQLITE_SCHEMA_VERSION,
  sqliteV9,
  sqliteV22,
} from "../src/sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteFile, upgradeSqliteSchema } from "../src/sqlite-schema/upgrade.ts";

const directory = tempDirs();
const time = "2024-01-02T03:04:05.123456Z";

function recoveryQueue(db: Database, status: "failed" | "interrupted") {
  const owner = randomUUID();
  const project = randomUUID();
  const thread = randomUUID();
  const source = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Project','project',?)").run(project, owner);
  db.query(`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status)
    VALUES(?, ?, ?, ?, 'main','gateway','openai','idle')`).run(thread, project, thread, owner);
  db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,status,input,author_user_id)
    VALUES(?,?,1,'user',?,'{}',?),(?,?,3,'user','queued','{"text":"Queued prompt"}',?)`).run(
    source,
    thread,
    status,
    owner,
    randomUUID(),
    thread,
    owner,
  );

  const insert = db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,status,input,resumes_turn_id,resume_reason)
    VALUES(?, ?, ?, 'recovery','queued','{}', ?, ?)`);

  return { insert, thread, source };
}

test.each([
  { schema: "fresh", create: createSqliteSchema },
  { schema: "v20", create: createSqliteSchemaV20 },
])("$schema threads start unpaused and retain a policy pause across restart", ({ create }) => {
  const path = join(directory("canopy-policy-pause-"), "gateway.sqlite");
  let expectedTurn: string;
  {
    using db = new Database(path, { create: true });
    create(db);
    const { thread, source } = recoveryQueue(db, "failed");
    upgradeSqliteSchema(db);
    expect(db.query("SELECT policy_paused_turn_id FROM threads WHERE id=?").values(thread)).toEqual([[null]]);
    db.query("UPDATE threads SET policy_paused_turn_id=? WHERE id=?").run(source, thread);
    expectedTurn = source;
  }

  using db = new Database(path, { readwrite: true });
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  const pause = db.query("SELECT policy_paused_turn_id FROM threads");
  expect(pause.values()).toEqual([[expectedTurn]]);
  db.query("UPDATE threads SET policy_paused_turn_id=NULL WHERE policy_paused_turn_id=?").run(expectedTurn);
  expect(pause.values()).toEqual([[null]]);
});

test("v9 keeps queued messages and allows a distinct quota continuation", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV8(db);
  db.exec(sqliteV9);
  db.exec("PRAGMA user_version=9");
  const { insert, thread, source } = recoveryQueue(db, "failed");
  const recovery = randomUUID();
  expect(sqliteArchiveVersion(db)).toBe(9);
  expect(() => insert.run(recovery, thread, 2, source, "provider_quota")).toThrow("turns_provider_not_queued");
  upgradeSqliteSchema(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  insert.run(recovery, thread, 2, source, "provider_quota");
  expect(() => insert.run(randomUUID(), thread, 4, source, "provider_quota")).toThrow("UNIQUE");
  expect(db.query("SELECT status,input FROM turns WHERE thread_id=? ORDER BY ordinal").values(thread)).toEqual([
    ["failed", "{}"],
    ["queued", "{}"],
    ["queued", '{"text":"Queued prompt"}'],
  ]);
});

test("v18 keeps existing recoveries and allows one worker update continuation per interrupted turn", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV18(db);
  const { insert, thread, source } = recoveryQueue(db, "interrupted");
  insert.run(randomUUID(), thread, 2, source, "provider_quota");
  const resume = (reason: string | null, ordinal: number) => insert.run(randomUUID(), thread, ordinal, source, reason);
  expect(() => resume("worker_update", 4)).toThrow("turns_provider_not_queued");

  upgradeSqliteSchema(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  resume("worker_update", 4);
  expect(() => resume("worker_update", 5)).toThrow("UNIQUE constraint failed: turns.resumes_turn_id");
  expect(() => resume(null, 5)).toThrow("turns_provider_not_queued");
  expect(db.query("SELECT resume_reason FROM turns WHERE resumes_turn_id=? ORDER BY ordinal").values(source)).toEqual([
    ["provider_quota"],
    ["worker_update"],
  ]);
});

test("v6 backfills retained activity once, ignoring moved thread creation", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV6(db);
  const owner = randomUUID();
  const project = randomUUID();
  const thread = randomUUID();
  const moved = randomUUID();
  const turn = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Project','project',?)").run(project, owner);

  const insertThread =
    db.query(`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status,created_at,creation_request_id)
    VALUES(?, ?, ?, ?, 'main','gateway','openai','idle',?,?)`);

  insertThread.run(thread, project, thread, owner, time, null);
  insertThread.run(moved, project, moved, owner, time, "move:receipt");
  db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,status,input,started_at,author_user_id)
    VALUES(?,?,1,'user','running','{}',?,?)`).run(turn, thread, time, owner);
  db.query(`INSERT INTO thread_events(thread_id,seq,event_id,turn_id,origin,kind,item_id,payload,occurred_at)
    VALUES(?,1,?,?,'worker','item_completed','reply','{}',?)`).run(thread, randomUUID(), turn, time);
  db.query(`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
    VALUES(?,'reply',?,'agent_message','completed','{}',1,1)`).run(thread, turn);

  upgradeSqliteSchema(db);
  upgradeSqliteSchema(db);
  expect(
    db.query("SELECT owner_user_id,day,threads,subagents,turns,messages FROM owner_activity_days").values(),
  ).toEqual([[owner, "2024-01-02", 1, 0, 1, 1]]);
  expect(db.query("SELECT owner_user_id,day,provider,profile_id FROM owner_activity_agents").values()).toEqual([
    [owner, "2024-01-02", "openai", "native"],
  ]);
});

test("v7 opens provider usage for Antigravity and preserves saved quota, activity and bot limit behavior", () => {
  using db = new Database(":memory:", { safeIntegers: true });
  createSqliteSchemaV7(db);
  const owner = randomUUID();
  const worker = randomUUID();
  const bot = randomUUID();
  const routine = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO owner_activity_days(owner_user_id,day,turns) VALUES(?,'2024-01-02',4)").run(owner);
  db.query("INSERT INTO workers(id,name,credential_hash) VALUES(?,'Worker','test')").run(worker);
  db.query(
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
  ).run(bot, owner);
  db.query(`INSERT INTO bot_routines(id,bot_id,title,instructions,schedule_text,hops,kind,event,filter)
    VALUES(?,?,'Quota','Review quota','',1,'trigger','provider.limit','{}')`).run(routine, bot);
  db.query(`INSERT INTO bot_trigger_scopes(trigger_id,owner_user_id,event,kind,ref_id)
    VALUES(?,?,'provider.limit','profile','codex/native'),(?,?,'provider.limit','profile','antigravity/native')`).run(
    routine,
    owner,
    routine,
    owner,
  );
  const account = "a".repeat(64);
  const configVersion = 9007199254740993n;
  const snapshot = '{"windows":[{"key":"daily","usedPercent":30}]}';

  const insert =
    db.query(`INSERT INTO provider_usage(worker_id,provider,profile_id,account_key,config_version,snapshot,observed_at)
    VALUES(?,?,'native',?,?,?,?)`);

  insert.run(worker, 2, account, configVersion, snapshot, time);
  expect(() => insert.run(worker, 4, account, configVersion, snapshot, time)).toThrow("provider_usage_provider_check");

  upgradeSqliteSchema(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(db.query("SELECT owner_user_id,day,turns FROM owner_activity_days").values()).toEqual([
    [owner, "2024-01-02", 4n],
  ]);
  expect(
    db
      .query(`SELECT worker_id,provider,profile_id,account_key,config_version,snapshot,observed_at
    FROM provider_usage`)
      .values(),
  ).toEqual([[worker, 2n, "native", account, configVersion, snapshot, time]]);
  insert.run(worker, 4, account, configVersion, snapshot, time);
  expect(() => insert.run(worker, 5, account, configVersion, snapshot, time)).toThrow("provider_usage_provider_check");
  db.query("UPDATE provider_usage SET snapshot=?,observed_at=?").run(
    '{"windows":[{"key":"daily","usedPercent":70}]}',
    "2024-01-02T03:05:05.123456Z",
  );
  expect(
    db
      .query(`SELECT owner_user_id,event,facts->>'$.scope.profile',facts->>'$.fields.used_percent'
    FROM bot_trigger_events`)
      .values(),
  ).toEqual([[owner, "provider.limit", "codex/native", 70]]);
});

test.each([
  { version: 5, create: createSqliteSchemaV5 },
  { version: 17, create: createSqliteSchemaV17 },
  { version: 42, create: createSqliteSchemaV42 },
  { version: 43, create: createSqliteSchemaV43 },
])("v$version upgrades preserve bus receipts and enforce the updated tool allowlist", ({ version, create }) => {
  using db = new Database(":memory:");
  create(db);
  const owner = randomUUID();
  const project = randomUUID();
  const thread = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Project','project',?)").run(project, owner);
  db.query(`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status)
    VALUES(?,?,?,?,'main','gateway','openai','idle')`).run(thread, project, thread, owner);

  const store = (tool: string) =>
    db
      .query(
        "INSERT INTO agent_bus_calls(id,source_thread_id,tool,arguments,status,completed_at) VALUES(?,?,?,'{}','completed',?)",
      )
      .run(randomUUID(), thread, tool, time);

  store("list_threads");

  if (version === 5) expect(() => store("propose_plugin")).toThrow("agent_bus_calls_tool_check");

  if (version < 18) expect(() => store("show_model")).toThrow("agent_bus_calls_tool_check");
  else store("show_model");

  if (version < 43) expect(() => store("show_timeline")).toThrow("agent_bus_calls_tool_check");
  else store("show_timeline");
  expect(() => store("create_watchdog")).toThrow("agent_bus_calls_tool_check");

  upgradeSqliteSchema(db);
  store("propose_plugin");

  if (version < 18) store("show_model");

  if (version < 43) store("show_timeline");
  store("create_watchdog");
  store("list_watchdogs");
  store("cancel_watchdog");
  db.exec("UPDATE agent_bus_calls SET result='{\"updated\":true}' WHERE tool IN ('show_model', 'show_timeline')");
  expect(() => store("unknown_tool")).toThrow("agent_bus_calls_tool_check");
  expect(() => db.exec("UPDATE agent_bus_calls SET tool='unknown_tool'")).toThrow("agent_bus_calls_tool_check");
  expect(db.query("SELECT tool FROM agent_bus_calls ORDER BY tool").values()).toEqual([
    ["cancel_watchdog"],
    ["create_watchdog"],
    ["list_threads"],
    ["list_watchdogs"],
    ["propose_plugin"],
    ["show_model"],
    ["show_timeline"],
  ]);
});

function connectors(db: Database, owner: string) {
  const account = randomUUID();
  db.query(`INSERT INTO connector_accounts(id,owner_user_id,connector_type,name,namespace,url,transport,auth_kind,
    credentials,status,tools,revision) VALUES(?,?,'atlassian','Issues','issues','https://mcp.atlassian.com/v1/mcp/',
    'sse','oauth',x'AB','connected','["one"]',9007199254740993)`).run(account, owner);
  db.query(`INSERT INTO connector_oauth_states(state_hash,owner_user_id,account_id,browser_hash,credentials,account_revision,expires_at)
    VALUES('state',?,?,'browser',x'AB',1,?)`).run(owner, account, time);
}

function messenger(db: Database, owner: string) {
  const account = randomUUID(),
    bot = randomUUID(),
    route = randomUUID(),
    conv = randomUUID(),
    turn = randomUUID(),
    input = randomUUID();

  db.query(
    "INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials) VALUES(?,?,'Telegram','telegram','team',x'AC')",
  ).run(account, owner);
  db.query(
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
  ).run(bot, owner);
  db.query(
    `INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids) VALUES(?,?,?,?,'["-123"]','["amy","bob"]')`,
  ).run(route, owner, bot, account);
  db.query(
    "INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until) VALUES(?,?,'-123','55',?)",
  ).run(conv, route, time);
  db.query("INSERT INTO bot_turns(id,bot_id,client_request_id,input,conversation_id) VALUES(?,?,?,'Prompt',?)").run(
    turn,
    bot,
    "messenger:" + input,
    conv,
  );
  db.query(
    "INSERT INTO bot_channel_inputs(id,conversation_id,turn_id,text,status) VALUES(?,?,?,'Group','applied')",
  ).run(input, conv, turn);

  const channel =
    db.query(`INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,
    provider_timestamp,received_at,input_id,source_edited,state) VALUES(?,?,?,?,?,'1704164645',?,?,?,'consumed')`);

  channel.run(conv, "12:0", "12", "amy", "[Message part 1/2]\nFirst", time, input, 0);
  channel.run(conv, "12:1", "12", "amy", "[Message part 2/2]\nSecond", time, input, 0);
  channel.run(conv, "13:0", "13", "amy", "stale edit", time, null, 1);
  channel.run(conv, "15:0", "15", "other", "unapproved", time, null, 0);
  db.query(`INSERT INTO bot_messages(id,seq,bot_id,turn_id,message_key,sender_id,recipient_id,text)
    VALUES(?,9007199254740993,?,?,'input','channel','agent','Original model input')`).run(randomUUID(), bot, turn);
  db.query(
    "INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text) VALUES(?,?,?,'activity:sent','activity','agent','Replied on Telegram')",
  ).run(randomUUID(), bot, turn);
  db.query(`INSERT INTO messenger_outbound(id,account_id,conversation_id,turn_id,channel_id,thread_id,text,status)
    VALUES(?,?,?,?,'-123','55','Sent text','sent')`).run(randomUUID(), account, conv, turn);

  const batched = randomUUID(),
    receiptTurn = randomUUID(),
    notify = randomUUID();

  db.query("INSERT INTO bot_turns(id,bot_id,client_request_id,input,conversation_id) VALUES(?,?,?,'Prompt',?)").run(
    receiptTurn,
    bot,
    "messenger:" + batched,
    conv,
  );
  db.query(
    "INSERT INTO bot_channel_inputs(id,conversation_id,turn_id,text,status) VALUES(?,?,?,'Batch','applied')",
  ).run(batched, conv, receiptTurn);
  channel.run(conv, "21:0", "21", "amy", "First reply", time, batched, 0);
  channel.run(conv, "22:0", "22", "bob", "Second reply", time, batched, 0);
  db.query(
    "INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text) VALUES(?,?,?,?,'activity','agent','Received 2 Telegram messages in group')",
  ).run(randomUUID(), bot, receiptTurn, "activity:received:" + batched);
  db.query("INSERT INTO bot_turns(id,bot_id,client_request_id,input) VALUES(?,?,?,'Notify')").run(
    notify,
    bot,
    "messenger-notify:" + receiptTurn,
  );
  db.query(
    "INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text) VALUES(?,?,?,'notify','agent','user','original')",
  ).run(randomUUID(), bot, notify);

  return { conv, bot };
}

test("v1 catalog and 0244–0246 data upgrade roll back together and retry once", () => {
  using db = new Database(join(directory("canopy-v1-upgrade-"), "gateway.sqlite"), { create: true });
  createSqliteSchemaV1(db);
  const objects = db.query("SELECT name,type,tbl_name,sql FROM sqlite_schema ORDER BY name,type").values();
  // Captured from a database created by the original v1 gateway, before it knew the v2 schema.
  expect(createHash("sha256").update(JSON.stringify(objects)).digest("hex")).toBe(
    "9641c5b2c060bc6561f95a88268c22b9c39b325062ae7f8128525dcc0d42749c",
  );
  const owner = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Original','admin')").run(owner);
  connectors(db, owner);
  const { conv, bot } = messenger(db, owner);
  // Two allowed authors for one Telegram message violate the new PK. Fail after 0244 updated the account.
  db.query(`INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,provider_timestamp,received_at)
    VALUES(?,'duplicate','12','bob','Conflicting identity','timestamp',?)`).run(conv, time);
  const clock = () => db.query("SELECT epoch,CAST(revision AS TEXT) FROM bot_view_clock").values();
  const original = clock();
  expect(() => upgradeSqliteSchema(db)).toThrow("UNIQUE");
  expect(sqliteArchiveVersion(db)).toBe(1);
  expect(db.query("SELECT transport,CAST(revision AS TEXT),hex(credentials) FROM connector_accounts").values()).toEqual(
    [["sse", "9007199254740993", "AB"]],
  );
  expect(db.query("SELECT count(*) FROM connector_oauth_states").values()).toEqual([[1]]);
  expect(clock()).toEqual(original);
  db.query("DELETE FROM bot_channel_messages WHERE message_id='duplicate'").run();
  upgradeSqliteSchema(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(
    db.query("SELECT url,status,credentials,tools,CAST(revision AS TEXT) FROM connector_accounts").values(),
  ).toEqual([["https://mcp.atlassian.com/v2/mcp", "needs_reconnect", null, "[]", "9007199254740994"]]);
  expect(db.query("SELECT count(*) FROM connector_oauth_states").values()).toEqual([[0]]);
  expect(
    db.query("SELECT message_id,author_id,text FROM telegram_channel_history ORDER BY message_id").values(),
  ).toEqual([
    [12, "amy", "FirstSecond"],
    [21, "amy", "First reply"],
    [22, "bob", "Second reply"],
  ]);
  expect(
    db
      .query("SELECT CAST(seq AS TEXT),recipient_id,text,messenger_body,messenger_label FROM bot_messages ORDER BY seq")
      .values(),
  ).toEqual([
    ["9007199254740993", bot, "Original model input", "FirstSecond", "amy · Telegram · channel -123 · thread 55"],
    ["9007199254740994", "channel", "Sent text", null, "Telegram"],
    ["9007199254740995", bot, "amy · First reply\nbob · Second reply", null, "Telegram in group"],
    ["9007199254740996", "user", "original", null, "Canopy · from Telegram · channel -123 · thread 55"],
  ]);
  const after = clock();
  expect(after[0]?.[0]).not.toBe(original[0]?.[0]);
  upgradeSqliteSchema(db);
  expect(clock()).toEqual(after);
  expect(db.query("SELECT received_at FROM bot_channel_messages WHERE message_id='12:0'").values()).toEqual([[time]]);
});

test("v17 preserves existing room job relations and enables bounded peer replies", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV16(db);
  const owner = randomUUID();
  const project = randomUUID();
  const worker = randomUUID();
  const command = randomUUID();
  const thread = randomUUID();
  const turn = randomUUID();
  const bot = randomUUID();
  const room = randomUUID();
  const member = randomUUID();
  const discussion = randomUUID();
  const job = randomUUID();
  const material = randomUUID();
  const finish = randomUUID();

  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Project','project',?)").run(project, owner);
  db.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES(?,?,'Worker','hash')").run(worker, owner);
  db.query(
    "INSERT INTO worker_commands(id,worker_id,kind,payload,status,expires_at) VALUES(?,?,'runBotTurn',X'00','delivered',?)",
  ).run(command, worker, "2030-01-01T00:00:00.000000Z");
  db.query(
    "INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status) VALUES(?,?,?,?,'main','gateway','openai','idle')",
  ).run(thread, project, thread, owner);
  db.query(
    "INSERT INTO turns(id,thread_id,ordinal,trigger,status,input,author_user_id) VALUES(?,?,1,'user','running','{}',?)",
  ).run(turn, thread, owner);
  db.query(
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,?,'{}','codex','native')",
  ).run(bot, owner, bot);
  db.query("INSERT INTO bot_rooms(id,owner_user_id,name,last_seq,epoch) VALUES(?,?,'Room',1,1)").run(room, owner);
  db.query("INSERT INTO bot_room_members(id,room_id,epoch,bot_id,name) VALUES(?,?,1,?,'Bot')").run(member, room, bot);
  db.query(
    "INSERT INTO bot_room_discussions(id,room_id,epoch,mode,status,recipient_ids,deadline_ms) VALUES(?,?,1,'opinions','collecting',?,9999999999999)",
  ).run(discussion, room, JSON.stringify([bot]));
  db.query(
    "INSERT INTO bot_room_entries(id,seq,room_id,epoch,discussion_id,kind,text) VALUES(?,1,?,1,?,'question','Hello')",
  ).run(discussion, room, discussion);
  db.query(
    "INSERT INTO bot_room_jobs(id,discussion_id,room_id,epoch,membership_id,bot_id,role,prompt,through_seq,status) VALUES(?,?,?,1,?,?,'opinion','Hello',1,'running')",
  ).run(job, discussion, room, member, bot);
  db.query("INSERT INTO bot_room_harness_runs(job_id,worker_id,command_id) VALUES(?,?,?)").run(job, worker, command);
  db.query(
    "INSERT INTO room_materials(id,room_id,epoch,entry_id,kind,source_id,source_revision,fields) VALUES(?,?,1,?,'attachment',?,'rev1','[]')",
  ).run(material, room, discussion, randomUUID());
  db.query("INSERT INTO room_material_reads(job_id,material_id) VALUES(?,?)").run(job, material);
  db.query("INSERT INTO bot_room_thread_delegations(job_id,discussion_id,thread_id,turn_id) VALUES(?,?,?,?)").run(
    job,
    discussion,
    thread,
    turn,
  );
  db.query(
    "INSERT INTO finish_checks(id,owner_user_id,kind,scope_id,source_id,actor_id,mode,created_ms,deadline_ms,state) VALUES(?,?,'room',?,?,?,'findings',1,2,'queued')",
  ).run(finish, owner, room, job, bot);

  upgradeSqliteSchema(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.query("SELECT max_follow_up_turns FROM bot_room_discussions WHERE id=?").get(discussion)).toEqual({
    max_follow_up_turns: 0,
  });
  expect(db.query("SELECT job_id FROM bot_room_harness_runs").values()).toEqual([[job]]);
  expect(db.query("SELECT job_id,material_id FROM room_material_reads").values()).toEqual([[job, material]]);
  expect(db.query("SELECT job_id FROM bot_room_thread_delegations").values()).toEqual([[job]]);
  expect(db.query("SELECT id FROM finish_checks").values()).toEqual([[finish]]);

  const replyOne = randomUUID();
  const replyTwo = randomUUID();

  const insertReply = db.query(
    "INSERT INTO bot_room_jobs(id,discussion_id,room_id,epoch,membership_id,bot_id,role,prompt,through_seq,status) VALUES(?,?,?,1,?,?,'reply','Hello',1,?)",
  );

  insertReply.run(replyOne, discussion, room, member, bot, "completed");
  insertReply.run(replyTwo, discussion, room, member, bot, "queued");
  expect(() => insertReply.run(randomUUID(), discussion, room, member, bot, "queued")).toThrow("UNIQUE");

  db.query("DELETE FROM bot_room_jobs WHERE id=?").run(job);
  expect(db.query("SELECT id FROM finish_checks WHERE id=?").all(finish)).toEqual([]);
});

test("v19 indexes retained issue chips once per message and follows queue and steer changes", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV19(db);
  const { thread, source } = recoveryQueue(db, "interrupted");
  const account = randomUUID();

  const issue = {
    kind: "MENTION_KIND_ISSUE",
    name: "APP-5",
    source: account,
    path: "https://linear.app/team/issue/APP-5",
    issue: { provider: "linear", title: "Bug" },
  };

  const input = JSON.stringify({
    message: "APP-5",
    mentions: [
      issue,
      issue,
      {
        ...issue,
        name: "org/repo#5",
        path: "https://github.com/org/repo/pull/5",
        issue: { provider: "github", pullRequest: true },
      },
    ],
  });

  db.query("UPDATE turns SET input=? WHERE id=?").run(input, source);
  db.query("UPDATE turns SET input=? WHERE status='queued'").run(JSON.stringify({ message: issue.path }));
  upgradeSqliteSchema(db);

  const rows = () =>
    db.query("SELECT thread_id,turn_id,steer_id,account_id,issue_key FROM issue_thread_mentions").values();

  expect(rows()).toEqual([[thread, source, null, account, "APP-5"]]);
  const steer = randomUUID();
  db.query(`INSERT INTO turn_steers(id,thread_id,turn_id,input,author_user_id)
    SELECT ?,thread_id,id,?,author_user_id FROM turns WHERE id=?`).run(steer, input, source);
  db.query("UPDATE turns SET input='{}' WHERE id=?").run(source);
  expect(rows()).toEqual([[thread, source, steer, account, "APP-5"]]);
  db.query("UPDATE turn_steers SET status='dropped' WHERE id=?").run(steer);
  expect(rows()).toEqual([]);
  db.query("UPDATE turns SET input=? WHERE status='queued'").run(input);
  expect(rows()).toHaveLength(1);
  db.exec("UPDATE turns SET status='cancelled' WHERE status='queued'");
  expect(rows()).toEqual([]);
});

test("v22 accepts only SQLite's exact column additions for both LF and CRLF bundles", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV21(db);
  const definition = db.query<{ sql: string }, [string]>("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?");
  const tables = ["thread_events", "thread_replication_content", "thread_replication_journal"];
  const before = tables.map((name) => ({ name, sql: definition.get(name)!.sql }));
  db.exec(sqliteV22);

  for (const { name, sql } of before) {
    const after = definition.get(name)!.sql;

    for (const eol of ["\n", "\r\n"]) {
      const source = sql.replaceAll(/\r?\n/g, eol);
      const target = after.replaceAll(/\r?\n/g, eol);
      assertStorageColumnLayout(name, source, target);
      expect(() => assertStorageColumnLayout(name, source, source)).toThrow("Unexpected SQLite storage column layout");
      const changed = target.replace("CHECK (", "CHECK (0 AND ");
      expect(() => assertStorageColumnLayout(name, source, changed)).toThrow("Unexpected SQLite storage column layout");
      const otherEnding = target.replace(eol, eol === "\n" ? "\r\n" : "\n");
      expect(() => assertStorageColumnLayout(name, source, otherEnding)).toThrow(
        "Unexpected SQLite storage column layout",
      );
    }
  }
});

test("a failed v22 queue backfill rolls back the storage columns and retries after reopening", async () => {
  const path = join(directory("canopy-storage-retry-"), "gateway.sqlite");
  {
    using db = new Database(path, { create: true });
    db.exec("PRAGMA journal_mode=WAL");
    createSqliteSchemaV21(db);
    recoveryQueue(db, "failed");
    // Make the queue INSERT fail after installing all three table definitions.
    db.exec("CREATE TEMP TABLE thread_storage_compaction(thread_id TEXT,ready_at TEXT)");
    await expect(upgradeSqliteFile(db)).rejects.toThrow("no column named event_seq");
    expect(db.query("PRAGMA writable_schema").values()).toEqual([[0]]);
    expect(sqliteArchiveVersion(db)).toBe(21);
  }

  using db = new Database(path, { readwrite: true });
  expect(sqliteArchiveVersion(db)).toBe(21);
  await upgradeSqliteFile(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(db.query("SELECT event_seq FROM thread_storage_compaction").values()).toEqual([[0]]);
  expect(db.query("PRAGMA integrity_check").values()).toEqual([["ok"]]);
});

test("upgrading a v22 gateway keeps queued work and prevents duplicate pool claims", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV22(db);
  const { thread } = recoveryQueue(db, "failed");
  upgradeSqliteSchema(db);
  const request = randomUUID();

  const insert = db.query(`INSERT INTO worker_pool_leases
    (id,owner_user_id,pool_id,template_hash,request_id,project_id,source_workspace_id,provider,profile_id,state,created_ms,updated_ms)
    SELECT ?,owner_user_id,'build','hash',?,project_id,?,'codex','build','queued',1,1 FROM threads WHERE id=?`);

  insert.run(randomUUID(), request, randomUUID(), thread);
  expect(() => insert.run(randomUUID(), request, randomUUID(), thread)).toThrow(
    "worker_pool_leases.owner_user_id, worker_pool_leases.request_id",
  );
  expect(db.query("SELECT ordinal FROM turns WHERE thread_id=? AND status='queued'").values(thread)).toEqual([[3]]);
});

test("a v23 operator lease keeps its cleanup handle and cannot be mistaken for a trial", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV23(db);
  const { thread } = recoveryQueue(db, "failed");
  const id = randomUUID();
  db.query(`INSERT INTO worker_pool_leases
    (id,owner_user_id,pool_id,template_hash,provider,profile_id,state,resource,created_ms,updated_ms)
    SELECT ?,owner_user_id,'build','hash','codex','build','warm','owned-vm',1,1 FROM threads WHERE id=?`).run(
    id,
    thread,
  );
  upgradeSqliteSchema(db);
  expect(db.query("SELECT resource,state,trial_request_id FROM worker_pool_leases WHERE id=?").values(id)).toEqual([
    ["owned-vm", "warm", null],
  ]);
  expect(() => db.query("UPDATE worker_pool_leases SET trial_request_id=? WHERE id=?").run(randomUUID(), id)).toThrow(
    "CHECK constraint failed",
  );
});

test("v24 queued snapshots stay local after SSH cloning becomes available", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV24(db);
  const { thread } = recoveryQueue(db, "failed");
  const id = randomUUID();
  db.query(`INSERT INTO worker_pool_leases
    (id,owner_user_id,pool_id,template_hash,provider,profile_id,state,request_id,project_id,
      source_workspace_id,revision,include_changes,created_ms,updated_ms)
    SELECT ?,owner_user_id,'build','hash','codex','build','queued',?,project_id,?,'local',1,1,1
    FROM threads WHERE id=?`).run(id, randomUUID(), randomUUID(), thread);
  upgradeSqliteSchema(db);
  expect(db.query("SELECT revision,include_changes,git_head FROM worker_pool_leases WHERE id=?").values(id)).toEqual([
    ["local", 1, ""],
  ]);
  expect(db.query("SELECT count(*) FROM worker_pool_git").values()).toEqual([[0]]);
  expect(() => db.query("UPDATE worker_pool_leases SET git_head=? WHERE id=?").run("1".repeat(40), id)).toThrow(
    "CHECK constraint failed",
  );
});

test("v25 manual SSH leases remain separate from delegated tasks and never acquire spending grants", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV25(db);
  const { thread } = recoveryQueue(db, "failed");
  const id = randomUUID();
  const head = "b".repeat(40);
  db.query(`INSERT INTO worker_pool_leases
    (id,owner_user_id,pool_id,template_hash,provider,profile_id,state,request_id,project_id,
      source_workspace_id,revision,git_head,created_ms,updated_ms)
    SELECT ?,owner_user_id,'build','hash','codex','build','queued',?,project_id,?,'checkout',?,1,1
    FROM threads WHERE id=?`).run(id, randomUUID(), randomUUID(), head, thread);
  upgradeSqliteSchema(db);
  expect(
    db
      .query(`SELECT git_head,git_branch,automation_kind,automation_id,automation_grant,max_task_usd
    FROM worker_pool_leases WHERE id=?`)
      .values(id),
  ).toEqual([[head, "", "", "", "", 0]]);
  expect(() => db.query("UPDATE worker_pool_leases SET git_branch='other' WHERE id=?").run(id)).toThrow(
    "CHECK constraint failed",
  );
});

test("v26 Boat pools retain their saved snapshot without acquiring a managed fork source", () => {
  const path = join(directory("canopy-v26-upgrade-"), "gateway.sqlite");
  const owner = randomUUID();
  const revision = randomUUID();
  const config = JSON.stringify({ pool: { id: "build", driver: "boat", image: "saved-build" } });

  {
    using db = new Database(path, { create: true });
    createSqliteSchemaV26(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
    db.query(`INSERT INTO worker_pool_configurations(owner_user_id,pool_id,revision,config,credentials)
      VALUES(?,'build',?,?,X'')`).run(owner, revision, config);
  }

  using db = new Database(path);
  upgradeSqliteSchema(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(
    db.query("SELECT revision,config FROM worker_pool_configurations WHERE owner_user_id=?").values(owner),
  ).toEqual([[revision, config]]);
  expect(db.query("SELECT job_id FROM worker_pool_boat_bases").values()).toEqual([]);
});

test.each([
  { schema: "fresh", create: createSqliteSchema },
  { schema: "v31", create: createSqliteSchemaV31 },
])("$schema keeps one pool network credential envelope per owner across restart", async ({ create }) => {
  const path = join(directory("canopy-pool-network-"), "gateway.sqlite");
  const owner = randomUUID();
  const other = randomUUID();
  const revision = randomUUID();
  const credentials = Uint8Array.of(0xff, 0, 1);
  {
    using db = new Database(path, { create: true });
    create(db);
    db.query(`INSERT INTO users(id,email,display_name,role)
      VALUES(?,'dev@localhost','Owner','admin'),(?,'other@localhost','Other','user')`).run(owner, other);
    db.query(`INSERT INTO worker_pool_configurations(owner_user_id,pool_id,revision,config,credentials)
      VALUES(?,'build',?,'{}',X'12')`).run(owner, randomUUID());
    await upgradeSqliteFile(db);
    expect(db.query("SELECT owner_user_id FROM worker_pool_network").values()).toEqual([]);

    const save = db.query("INSERT INTO worker_pool_network(owner_user_id,revision,credentials) VALUES(?,?,?)");
    save.run(owner, revision, credentials);
    expect(() => save.run(owner.toUpperCase(), randomUUID(), credentials)).toThrow(
      "UNIQUE constraint failed: worker_pool_network.owner_user_id",
    );
    expect(() => save.run(other, randomUUID(), "text")).toThrow("BLOB column worker_pool_network.credentials");
    save.run(other, randomUUID(), Uint8Array.of(2));
  }

  using db = new Database(path);
  db.exec("PRAGMA foreign_keys=ON");
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  db.query("DELETE FROM users WHERE id=?").run(other);
  expect(db.query("SELECT owner_user_id,revision,credentials FROM worker_pool_network").values()).toEqual([
    [owner, revision, credentials],
  ]);
  expect(
    db.query("SELECT hex(credentials) FROM worker_pool_configurations WHERE owner_user_id=?").values(owner),
  ).toEqual([["12"]]);
});

test.each([
  { schema: "fresh", create: createSqliteSchema },
  { schema: "v27", create: createSqliteSchemaV27 },
  { schema: "v28", create: createSqliteSchemaV28 },
  { schema: "v29", create: createSqliteSchemaV29 },
])("$schema automation runs and scenarios stay with the flow owner across restart", async ({ schema, create }) => {
  const path = join(directory("canopy-automations-"), "gateway.sqlite");
  const owner = randomUUID();
  const other = randomUUID();
  const flow = randomUUID();
  const run = randomUUID();
  const data = JSON.stringify([{ name: "Review", eventJson: '{"key":"APP-1"}', expectedPath: "yes" }]);
  {
    using db = new Database(path, { create: true });
    create(db);
    db.query(`INSERT INTO users(id,email,display_name,role)
      VALUES(?,'dev@localhost','Owner','admin'),(?,'other@localhost','Other','user')`).run(owner, other);

    // Seed existing flows before upgrading whenever the source schema supports them.
    if (schema === "v27") await upgradeSqliteFile(db);

    db.query(`INSERT INTO automation_flows(owner_user_id,id,name,enabled,graph_json,cursor,state_version,next_run_at)
      VALUES(?,?,'Review',1,'{}','9007199254740993',3,?)`).run(owner, flow, time);
    const insert = db.query("INSERT INTO automation_runs(id,owner_user_id,flow_id,event) VALUES(?,?,?,'Created')");
    expect(() => insert.run(run, other, flow)).toThrow("FOREIGN KEY constraint failed");
    insert.run(run, owner, flow);
  }

  {
    using db = new Database(path);
    await upgradeSqliteFile(db);
    expect(db.query("SELECT thread_id FROM automation_threads").values()).toEqual([]);
    expect(db.query("SELECT flow_id FROM automation_scenarios").values()).toEqual([]);

    const save = db.query("INSERT INTO automation_scenarios(owner_user_id,flow_id,revision,data) VALUES(?,?,2,?)");
    expect(() => save.run(other, flow, data)).toThrow("FOREIGN KEY constraint failed");
    save.run(owner, flow, data);
  }

  using db = new Database(path);
  db.exec("PRAGMA foreign_keys=ON");
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(
    db
      .query(`SELECT f.cursor,f.state_version,f.next_run_at,r.id,r.status FROM automation_flows f
    JOIN automation_runs r ON r.owner_user_id=f.owner_user_id AND r.flow_id=f.id WHERE f.owner_user_id=?`)
      .values(owner),
  ).toEqual([["9007199254740993", 3, time, run, "Running"]]);
  expect(db.query("SELECT owner_user_id,flow_id,revision,data FROM automation_scenarios").values()).toEqual([
    [owner, flow, 2, data],
  ]);
  db.query("DELETE FROM automation_flows WHERE owner_user_id=? AND id=?").run(owner, flow);
  expect(db.query("SELECT id FROM automation_runs").values()).toEqual([]);
  expect(db.query("SELECT flow_id FROM automation_scenarios").values()).toEqual([]);
});

test.each([
  { schema: "fresh", create: createSqliteSchema },
  { schema: "v30", create: createSqliteSchemaV30 },
])("$schema Discord verification survives restart only for the original account and bot", async ({ create }) => {
  const path = join(directory("canopy-discord-owner-"), "gateway.sqlite");
  const owner = randomUUID();
  const other = randomUUID();
  const account = randomUUID();
  const bot = "100000000000000001";
  const user = "100000000000000002";
  {
    using db = new Database(path, { create: true });
    create(db);
    db.query(`INSERT INTO users(id,email,display_name,role)
      VALUES(?,'dev@localhost','Owner','admin'),(?,'other@localhost','Other','user')`).run(owner, other);
    db.query(`INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials)
      VALUES(?,?,'Bot','discord',?,X'')`).run(account, owner, "discord:" + bot);
    await upgradeSqliteFile(db);
    expect(db.query("SELECT account_id FROM discord_account_owners").values()).toEqual([]);

    const save = db.query(`INSERT INTO discord_account_owners(account_id,owner_user_id,bot_user_id,discord_user_id,name)
      VALUES(?,?,?,?,'Ana')`);

    expect(() => save.run(account, other, bot, user)).toThrow("FOREIGN KEY constraint failed");
    save.run(account, owner, bot, user);
    expect(() => save.run(account, owner, bot, "100000000000000003")).toThrow("UNIQUE constraint failed");
  }

  using db = new Database(path);
  db.exec("PRAGMA foreign_keys=ON");
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  const read = db.query("SELECT discord_user_id,name FROM discord_account_owners WHERE account_id=?");
  expect(read.values(account)).toEqual([[user, "Ana"]]);

  for (const change of [
    "UPDATE messenger_accounts SET external_id='discord:100000000000000004'",
    `UPDATE messenger_accounts SET owner_user_id='${other}'`,
    "UPDATE messenger_accounts SET provider='telegram'",
    "UPDATE messenger_accounts SET deleted_at='2024-01-02T03:04:05.123456Z'",
    "DELETE FROM messenger_accounts",
  ]) {
    db.exec("SAVEPOINT revoke");
    db.exec(change);
    expect(read.values(account)).toEqual([]);
    db.exec("ROLLBACK TO revoke; RELEASE revoke");
  }
});
