import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { SQLITE_SCHEMA_VERSION } from "../src/sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteFile, upgradeSqliteSchema } from "../src/sqlite-schema/upgrade.ts";
import { openSqliteSchemaFileSnapshot, openSqliteSchemaSnapshot } from "./support/sqlite-upgrade-snapshots.ts";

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

  return { thread, source };
}

test("upgrading a v22 gateway keeps queued work and prevents duplicate pool claims", () => {
  using db = openSqliteSchemaSnapshot(22);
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
  using db = openSqliteSchemaSnapshot(23);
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
  using db = openSqliteSchemaSnapshot(24);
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
  using db = openSqliteSchemaSnapshot(25);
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
    using db = openSqliteSchemaFileSnapshot(path, 26);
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
  { schema: "fresh", version: SQLITE_SCHEMA_VERSION },
  { schema: "v31", version: 31 },
])("$schema keeps one pool network credential envelope per owner across restart", async ({ version }) => {
  const path = join(directory("canopy-pool-network-"), "gateway.sqlite");
  const owner = randomUUID();
  const other = randomUUID();
  const revision = randomUUID();
  const credentials = Uint8Array.of(0xff, 0, 1);
  {
    using db = openSqliteSchemaFileSnapshot(path, version);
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
  { schema: "fresh", version: SQLITE_SCHEMA_VERSION },
  { schema: "v27", version: 27 },
  { schema: "v28", version: 28 },
  { schema: "v29", version: 29 },
])("$schema automation runs and scenarios stay with the flow owner across restart", async ({ schema, version }) => {
  const path = join(directory("canopy-automations-"), "gateway.sqlite");
  const owner = randomUUID();
  const other = randomUUID();
  const flow = randomUUID();
  const run = randomUUID();
  const data = JSON.stringify([{ name: "Review", eventJson: '{"key":"APP-1"}', expectedPath: "yes" }]);
  {
    using db = openSqliteSchemaFileSnapshot(path, version);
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
  { schema: "fresh", version: SQLITE_SCHEMA_VERSION },
  { schema: "v30", version: 30 },
])("$schema Discord verification survives restart only for the original account and bot", async ({ version }) => {
  const path = join(directory("canopy-discord-owner-"), "gateway.sqlite");
  const owner = randomUUID();
  const other = randomUUID();
  const account = randomUUID();
  const bot = "100000000000000001";
  const user = "100000000000000002";
  {
    using db = openSqliteSchemaFileSnapshot(path, version);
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
