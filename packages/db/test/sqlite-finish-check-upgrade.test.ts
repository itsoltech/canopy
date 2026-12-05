import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createSqliteSchemaV13 } from "../src/sqlite-schema/index.ts";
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

  const insert = db.query(`INSERT INTO finish_checks(id,owner_user_id,kind,scope_id,actor_id,source_id,project_id,mode,
    state,created_ms,deadline_ms) VALUES(?,?,'room',?,'reviewer','result',?,'correct','queued',1,30001)`);

  insert.run("first", owner, room, project);
  expect(() => insert.run("replay", owner, room, project)).toThrow("UNIQUE");
  upgradeSqliteSchema(db);
  expect(db.query("SELECT id,state FROM finish_checks").all()).toEqual([{ id: "first", state: "queued" }]);
  db.query("DELETE FROM bot_rooms WHERE id=?").run(room);
  expect(db.query("SELECT * FROM finish_checks").all()).toEqual([]);
});
