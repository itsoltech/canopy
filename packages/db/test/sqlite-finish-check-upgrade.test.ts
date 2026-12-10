import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createSqliteSchemaV13, createSqliteSchemaV14 } from "../src/sqlite-schema/index.ts";
import { upgradeSqliteSchema } from "../src/sqlite-schema/upgrade.ts";

test("v13 rooms survive upgrade with checks opt-in and one durable decision per source", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV13(db);

  const owner = Bun.randomUUIDv7(),
    project = Bun.randomUUIDv7(),
    room = Bun.randomUUIDv7();

  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Weekly','weekly',?)").run(project, owner);
  db.query("INSERT INTO bot_rooms(id,project_id,owner_user_id,name) VALUES(?,?,?,'Results')").run(room, project, owner);
  upgradeSqliteSchema(db);
  expect(db.query("SELECT name FROM bot_rooms WHERE id=?").get(room)).toEqual({ name: "Results" });
  expect(db.query("SELECT * FROM finish_policies").all()).toEqual([]);

  const insert = db.query(`INSERT INTO finish_checks(id,owner_user_id,kind,scope_id,actor_id,source_id,mode,
    state,created_ms,deadline_ms) VALUES(?,?,'room',?,'reviewer','result','correct','queued',1,30001)`);

  insert.run("first", owner, room);
  expect(() => insert.run("replay", owner, room)).toThrow("UNIQUE");
  upgradeSqliteSchema(db);
  expect(db.query("SELECT id,state FROM finish_checks").all()).toEqual([{ id: "first", state: "queued" }]);
  db.query("DELETE FROM bot_rooms WHERE id=?").run(room);
  expect(db.query("SELECT * FROM finish_checks").all()).toEqual([]);
});

test("v14 rooms keep their history, membership, effective check policies and charges after project deletion", () => {
  using db = new Database(":memory:");
  createSqliteSchemaV14(db);

  const owner = Bun.randomUUIDv7(),
    project = Bun.randomUUIDv7(),
    bot = Bun.randomUUIDv7();

  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Review','review',?)").run(project, owner);
  db.query(
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'create','{}','codex','native')",
  ).run(bot, owner);
  const room = db.query("INSERT INTO bot_rooms(id,name,project_id,owner_user_id,last_seq) VALUES(?1,?1,?2,?3,23)");

  for (const id of ["capped", "implicit", "limited"]) room.run(id, project, owner);
  const policy = db.query("INSERT INTO finish_policies(owner_user_id,kind,scope_id,mode,changed_ms) VALUES(?,?,?,?,?)");
  policy.run(owner, "project", project, "findings", 12);
  policy.run(owner, "room", "capped", "correct", 19);
  policy.run(owner, "room", "limited", "shadow", 4);
  db.query("INSERT INTO bot_room_members(id,room_id,epoch,bot_id,name) VALUES('member','capped',1,?,'Reader')").run(
    bot,
  );
  db.exec(
    "INSERT INTO bot_room_entries(id,room_id,seq,epoch,kind,text) VALUES('note','capped',23,1,'note','Previous discussion')",
  );

  const discussion = db.query(
    "INSERT INTO bot_room_discussions(id,room_id,mode,epoch,status,recipient_ids,deadline_ms) VALUES(?,'capped','opinions',1,'collecting','[]',1)",
  );

  const job = db.query(
    "INSERT INTO bot_room_jobs(id,discussion_id,room_id,epoch,membership_id,bot_id,role,prompt,through_seq,status) VALUES(?1,?1,'capped',1,'member',?2,'opinion','Read',23,?3)",
  );

  for (const status of ["running", "queued"]) {
    discussion.run(status);
    job.run(status, bot, status);
  }

  db.query(
    "INSERT INTO finish_checks(id,owner_user_id,kind,scope_id,actor_id,source_id,project_id,mode,state,created_ms,deadline_ms) VALUES('check',?,'room','capped',?,'completed-job',?,'findings','finished',1,2)",
  ).run(owner, bot, project);
  db.query(
    "INSERT INTO finish_budget_reservations(id,owner_user_id,scope_kind,scope_id,day_ms,tokens,settled) VALUES('check',?,'project',?,0,123,1)",
  ).run(owner, project);
  upgradeSqliteSchema(db);

  db.query("UPDATE bots SET configuration=? WHERE id=?").run(
    '{"projectScope":{"allProjects":false,"projectIds":[]}}',
    bot,
  );
  db.query("UPDATE projects SET archived_at='2026-12-05T00:00:00.000000Z' WHERE id=?").run(project);
  db.query("DELETE FROM projects WHERE id=?").run(project);
  expect(db.query("SELECT id,status FROM bot_room_jobs ORDER BY id").all()).toEqual([
    { id: "queued", status: "queued" },
    { id: "running", status: "cancelled" },
  ]);
  expect(db.query("SELECT id,status FROM bot_room_discussions ORDER BY id").all()).toEqual([
    { id: "queued", status: "collecting" },
    { id: "running", status: "stopped" },
  ]);
  expect(db.query("SELECT owner_user_id,last_seq FROM bot_rooms WHERE id='capped'").get()).toEqual({
    owner_user_id: owner,
    last_seq: 23,
  });
  expect(db.query("SELECT seq,text FROM bot_room_entries WHERE id='note'").get()).toEqual({
    seq: 23,
    text: "Previous discussion",
  });
  expect(db.query("SELECT bot_id FROM bot_room_members WHERE id='member'").get()).toEqual({ bot_id: bot });
  expect(db.query("SELECT scope_id,mode,changed_ms FROM finish_policies ORDER BY scope_id").all()).toEqual([
    { scope_id: "capped", mode: "findings", changed_ms: 19 },
    { scope_id: "implicit", mode: "findings", changed_ms: 12 },
    { scope_id: "limited", mode: "shadow", changed_ms: 12 },
  ]);
  expect(db.query("SELECT project_id,state FROM finish_checks WHERE id='check'").get()).toEqual({
    project_id: null,
    state: "finished",
  });
  expect(
    db.query("SELECT scope_kind,scope_id,tokens,settled FROM finish_budget_reservations WHERE id='check'").get(),
  ).toEqual({ scope_kind: "room", scope_id: "capped", tokens: 123, settled: 1 });

  db.query("UPDATE bots SET archived_at='2026-12-05T00:00:00.000000Z' WHERE id=?").run(bot);
  expect(db.query("SELECT status FROM bot_room_jobs WHERE id='queued'").get()).toEqual({ status: "cancelled" });
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
});
