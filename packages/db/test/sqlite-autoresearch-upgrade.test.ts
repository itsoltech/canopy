import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import {
  getResearch,
  insertResearch,
  listResearch,
  updateResearch,
} from "../../../apps/gateway/src/store/autoresearch.ts";
import { sqliteLayer, sqliteTimestamp } from "../src/sqlite-client/index.ts";
import { targetTables } from "../src/sqlite-import/catalog.ts";
import {
  createSqliteSchema,
  createSqliteSchemaV38,
  createSqliteSchemaV39,
  createSqliteSchemaV40,
  createSqliteSchemaV41,
  SQLITE_SCHEMA_VERSION,
} from "../src/sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteFile } from "../src/sqlite-schema/upgrade.ts";

const directory = tempDir("canopy-autoresearch-");

function project(db: Database) {
  const owner = randomUUID();
  const other = randomUUID();
  const projectId = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','p')").run(projectId, owner);
  // Create this owner after project replication so no unrelated receipts prevent account deletion.
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'other@localhost','Other','user')").run(other);

  return { owner, other, projectId };
}

test.each([
  { schema: "fresh", create: createSqliteSchema },
  { schema: "v38", create: createSqliteSchemaV38 },
])("$schema binds local autoresearch results to the project owner and bounds the cache", async ({ schema, create }) => {
  using db = new Database(":memory:");
  create(db);
  const { owner, other, projectId } = project(db);

  if (schema === "v38") {
    expect(sqliteArchiveVersion(db)).toBe(38);
    await upgradeSqliteFile(db);
  }

  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  const imported = targetTables(db);
  expect(imported).not.toContain("autoresearch_cleanup");
  expect(imported).not.toContain("autoresearch_deleted");
  expect(imported).not.toContain("autoresearch_plans");
  expect(imported).not.toContain("autoresearch_runs");
  expect(imported).not.toContain("autoresearch_sources");
  expect(imported).not.toContain("autoresearch_templates");
  expect(imported).not.toContain("autoresearch_threads");
  expect(imported).not.toContain("autoresearch_trials");
  expect(imported).not.toContain("autoresearch_worktrees");
  const id = randomUUID();

  const save = db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json,cache)
    VALUES(?,?,?,'completed',1,'{}',zeroblob(?))`);

  expect(() => save.run(other, id, projectId, 0)).toThrow("FOREIGN KEY constraint failed");
  expect(() => save.run(owner, id, projectId, 262145)).toThrow("length(cache)");
  save.run(owner, id, projectId, 262144);

  const trial = db.query(`INSERT INTO autoresearch_trials(owner_user_id,run_id,idx,modified,trial_json)
    VALUES(?,?,1,1,'{"index":1,"decision":"supported","durationMs":0}')`);

  expect(() => trial.run(other, id)).toThrow("FOREIGN KEY constraint failed");
  expect(() => trial.run(owner, randomUUID())).toThrow("FOREIGN KEY constraint failed");
  trial.run(owner, id);
  const cite = db.query("INSERT INTO autoresearch_sources(owner_user_id,run_id,url) VALUES(?,?,'https://example.org')");
  expect(() => cite.run(other, id)).toThrow("FOREIGN KEY constraint failed");
  cite.run(owner, id);
  expect(() => cite.run(owner, id)).toThrow("UNIQUE constraint failed");
  db.query("UPDATE projects SET config_deleted=1 WHERE id=?").run(projectId);
  const results = db.query("SELECT id FROM autoresearch_runs WHERE owner_user_id=?");
  const trials = db.query("SELECT idx FROM autoresearch_trials WHERE owner_user_id=? AND run_id=?");
  expect(results.values(owner)).toEqual([[id]]);
  expect(trials.values(owner, id)).toEqual([[1]]);
  db.query("DELETE FROM projects WHERE id=?").run(projectId);
  expect(results.values(owner)).toEqual([]);
  expect(trials.values(owner, id)).toEqual([]);
  expect(db.query("SELECT run_id FROM autoresearch_sources").values()).toEqual([]);
});

test("v39 preserves trials and rebuilds per-run source counts and evaluator time across restarts", async () => {
  const path = join(directory, "trials.sqlite");
  const id = randomUUID();
  const sourcesId = randomUUID();
  const baseline = { index: 0, decision: "baseline", durationMs: 312, metrics: { score: 0.125 } };
  const improved = { index: 1, parentIndex: 0, decision: "improved", durationMs: 11, metrics: { score: 0.25 } };
  const pending = { index: 2, parentIndex: 1, decision: "pending", durationMs: 0, candidateJson: '{"depth":5}' };
  const urls = ["https://example.org/A", "https://example.org/a"] as const;
  const source = { index: 1, decision: "supported", durationMs: 0, sources: [urls[0]] };
  const followUp = { ...source, index: 2, parentIndex: 1, sources: urls };
  const requestId = randomUUID();
  const run = { config: { mode: "measure" }, revision: "commit", report: "Findings" };
  const config = { mode: "sources" };

  const { owner, other } = await (async () => {
    using db = new Database(path, { create: true });
    createSqliteSchemaV39(db);
    const ids = project(db);
    const otherProject = randomUUID();
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Other','other')").run(
      otherProject,
      ids.other,
    );

    const save = db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json,cache)
      VALUES(?,?,?,'paused',?,?,X'FF')`);

    const state = JSON.stringify({ requestId, run: { ...run, trials: [baseline, improved, pending] } });

    save.run(ids.owner, id, ids.projectId, 17, state);
    save.run(ids.owner, sourcesId, ids.projectId, 3, JSON.stringify({ run: { config, trials: [source, followUp] } }));
    save.run(ids.other, sourcesId, otherProject, 7, JSON.stringify({ run: { config, trials: [source] } }));
    expect(sqliteArchiveVersion(db)).toBe(39);
    await upgradeSqliteFile(db);

    return ids;
  })();

  using db = new Database(path);
  await upgradeSqliteFile(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  const state = db.query("SELECT revision,state_json,hex(cache) FROM autoresearch_runs WHERE owner_user_id=? AND id=?");
  expect(state.values(owner, id)).toEqual([
    [17, JSON.stringify({ requestId, run: { ...run, trials: [], evaluatorMs: 323 } }), "FF"],
  ]);
  expect(state.values(owner, sourcesId)).toEqual([
    [3, JSON.stringify({ run: { config, trials: [], sourceCount: 2 } }), "FF"],
  ]);
  expect(state.values(other, sourcesId)).toEqual([
    [7, JSON.stringify({ run: { config, trials: [], sourceCount: 1 } }), "FF"],
  ]);

  const rows = db.query(`SELECT idx,modified,marked,parent_idx,decision,duration_ms,trial_json FROM autoresearch_trials
    WHERE owner_user_id=? AND run_id=? ORDER BY modified,idx`);

  const citations = db.query("SELECT url FROM autoresearch_sources WHERE owner_user_id=? AND run_id=? ORDER BY url");

  expect(rows.values(owner, id.toUpperCase())).toEqual([
    [0, 17, 0, null, "baseline", 312, JSON.stringify(baseline)],
    [1, 17, 0, 0, "improved", 11, JSON.stringify(improved)],
    [2, 17, 0, 1, "pending", 0, JSON.stringify(pending)],
  ]);
  expect(rows.values(owner, sourcesId)).toEqual([
    [1, 3, 0, null, "supported", 0, JSON.stringify(source)],
    [2, 3, 0, 1, "supported", 0, JSON.stringify(followUp)],
  ]);
  expect(citations.values(owner, sourcesId)).toEqual([[urls[0]], [urls[1]]]);
  db.query("DELETE FROM autoresearch_runs WHERE owner_user_id=? AND id=?").run(owner, sourcesId);
  expect(rows.values(owner, sourcesId)).toEqual([]);
  expect(citations.values(owner, sourcesId)).toEqual([]);
  expect(rows.values(owner, id)).toHaveLength(3);
  expect(rows.values(other, sourcesId)).toEqual([[1, 7, 0, null, "supported", 0, JSON.stringify(source)]]);
  expect(citations.values(other, sourcesId)).toEqual([[urls[0]]]);
});

test.each([
  { schema: "fresh", create: createSqliteSchema },
  { schema: "v40", create: createSqliteSchemaV40 },
])(
  "$schema removes plans with their thread and keeps saved templates scoped to the owner",
  async ({ schema, create }) => {
    using db = new Database(":memory:");
    create(db);
    const { owner, other, projectId } = project(db);
    const thread = randomUUID();
    const sibling = randomUUID();

    const addThread = db.query(`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider)
    VALUES(?,?,?,?,'main','gateway','openai')`);

    addThread.run(thread, projectId, thread, owner);
    addThread.run(sibling, projectId, sibling, owner);

    if (schema === "v40") {
      expect(sqliteArchiveVersion(db)).toBe(40);
      await upgradeSqliteFile(db);
    }

    expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
    const id = randomUUID();
    const config = '{"mode":"measure","metric":"accuracy"}';
    const plan = db.query("INSERT INTO autoresearch_plans(owner_user_id,id,thread_id,config_json) VALUES(?,?,?,?)");
    expect(() => plan.run(other, id, thread, config)).toThrow("FOREIGN KEY constraint failed");
    plan.run(owner, id, thread, config);
    plan.run(owner, randomUUID(), thread, "{}");
    plan.run(owner, randomUUID(), sibling, "{}");
    expect(() => plan.run(owner, id, sibling, config)).toThrow("UNIQUE constraint failed");

    const drafts = db.query(
      "SELECT config_json FROM autoresearch_plans WHERE owner_user_id=? AND thread_id=? ORDER BY config_json",
    );

    expect(drafts.values(owner.toUpperCase(), thread.toUpperCase())).toEqual([[config], ["{}"]]);

    const save = db.query("INSERT INTO autoresearch_templates(owner_user_id,id,name,config_json) VALUES(?,?,?,?)");
    expect(() => save.run(randomUUID(), id, "Accuracy", config)).toThrow("FOREIGN KEY constraint failed");
    save.run(owner, id, "Accuracy", config);
    save.run(other, id, "Private", "{}");
    expect(() => save.run(owner, id, "Duplicate", config)).toThrow("UNIQUE constraint failed");
    db.query("UPDATE threads SET deleted_at=created_at WHERE id=?").run(thread);
    expect(drafts.values(owner, thread)).toEqual([]);
    expect(drafts.values(owner, sibling)).toEqual([["{}"]]);
    expect(() => plan.run(owner, id, thread, config)).toThrow("permanently deleted");
    expect(() => db.query("UPDATE autoresearch_plans SET thread_id=? WHERE thread_id=?").run(thread, sibling)).toThrow(
      "permanently deleted",
    );
    db.query("DELETE FROM threads WHERE id=?").run(sibling);
    expect(drafts.values(owner, sibling)).toEqual([]);
    db.query("DELETE FROM users WHERE id=?").run(other);
    const templates = db.query("SELECT owner_user_id,name,config_json FROM autoresearch_templates WHERE id=?");
    expect(templates.values(id.toUpperCase())).toEqual([[owner, "Accuracy", config]]);
  },
);

function researchThreads(db: Database) {
  const { owner, other, projectId } = project(db);
  const workerId = randomUUID();
  const workspaceId = randomUUID();
  db.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES(?,?,'Worker','test')").run(
    workerId,
    owner,
  );
  db.query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(?,?,?,'repo')").run(
    workspaceId,
    projectId,
    workerId,
  );

  function thread(tree?: string) {
    const id = randomUUID();
    const cwd = tree ? "trees/" + tree : "repo";

    if (tree)
      db.query(`INSERT INTO worktrees(id,owner_user_id,project_id,workspace_id,worker_id,repo_root,path,branch)
        VALUES(?,?,?,?,?,'repo',?,'experiment')`).run(tree, owner, projectId, workspaceId, workerId, cwd);

    db.query(`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,
      worker_id,workspace_id,cwd,worktree_id,status)
      VALUES(?,?,?,?,'main','worker','codex',?,?,?,?,'idle')`).run(
      id,
      projectId,
      id,
      owner,
      workerId,
      workspaceId,
      cwd,
      tree ?? null,
    );

    return id;
  }

  const config = { projectId, workspaceId };

  function run(
    roles: { threadId?: string; reviewThreadId?: string; implementerThreadId?: string },
    placement = config,
  ) {
    const id = randomUUID();
    const state = { workerId, run: { id, ...roles, config: placement } };
    db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json)
      VALUES(?,?,?,'completed',1,?)`).run(owner, id, projectId, JSON.stringify(state));

    return id;
  }

  function plan(threadId: string, worktreeId = "", followUp = false) {
    const input = { config, ...(followUp && { threadId }) };
    const saved = { input, workerId, worktreeId, requestId: randomUUID() };
    db.query("INSERT INTO autoresearch_plans(owner_user_id,id,thread_id,config_json) VALUES(?,?,?,?)").run(
      owner,
      randomUUID(),
      threadId,
      JSON.stringify(saved),
    );
  }

  return { owner, other, workerId, config, thread, run, plan };
}

test("v41 restores execution roles and repeated planning turns without adopting a later checkout", async () => {
  using db = new Database(":memory:");
  createSqliteSchemaV41(db);
  const { owner, other, thread, run, plan } = researchThreads(db);
  const researcher = thread(randomUUID());
  const reviewer = thread();
  const implementer = thread();
  const tree = randomUUID();
  const planner = thread(tree);
  const sources = run({ threadId: researcher.toUpperCase(), reviewThreadId: reviewer });
  const experiment = run({ implementerThreadId: implementer });
  // A stale reference in another owner's history cannot hide a valid assignment.
  const otherProject = randomUUID();
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Other','other')").run(otherProject, other);
  db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json)
    SELECT ?,id,?,status,revision,json_set(state_json,'$.run.config.projectId',?)
    FROM autoresearch_runs WHERE owner_user_id=? AND id=?`).run(other, otherProject, otherProject, owner, sources);
  db.query("UPDATE threads SET status='archived',archived_at=created_at WHERE id=?").run(reviewer);
  plan(planner, tree);
  plan(planner, tree, true);
  expect(sqliteArchiveVersion(db)).toBe(41);
  await upgradeSqliteFile(db);

  const links = db.query(`SELECT thread_id,run_id,role,worktree_id,archive_done FROM autoresearch_threads
    WHERE owner_user_id=? ORDER BY role`);

  expect(links.values(owner.toUpperCase())).toEqual([
    [implementer, experiment, "implementer", null, 0],
    [planner, null, "planner", tree, 1],
    [researcher, sources, "researcher", null, 0],
    [reviewer, sources, "reviewer", null, 1],
  ]);
  expect(db.query("SELECT worktree_id FROM autoresearch_worktrees").values()).toEqual([]);
  expect(db.query("SELECT resource FROM autoresearch_cleanup").values()).toEqual([]);
  expect(db.query("SELECT id FROM autoresearch_deleted").values()).toEqual([]);
});

test("v41 skips ambiguous, moved, deleted and title-only threads before any automatic cleanup", async () => {
  using db = new Database(":memory:");
  createSqliteSchemaV41(db);
  const { thread, run, plan, config } = researchThreads(db);
  const twice = thread();
  run({ threadId: twice, reviewThreadId: twice });
  const shared = thread();
  run({ threadId: shared });
  run({ threadId: shared.toUpperCase() }, { ...config, workspaceId: randomUUID() });
  const mixed = thread();
  plan(mixed);
  run({ threadId: mixed });
  const conflict = thread();
  plan(conflict);
  plan(conflict, randomUUID(), true);
  plan(thread(randomUUID()), randomUUID());
  run({ threadId: thread() }, { ...config, workspaceId: randomUUID() });
  run({ threadId: thread() }, { ...config, projectId: randomUUID() });
  const relocated = run({ threadId: thread() });
  db.query("UPDATE autoresearch_runs SET state_json=json_set(state_json,'$.workerId',?) WHERE id=?").run(
    randomUUID(),
    relocated,
  );
  const deleted = thread();
  run({ threadId: deleted });
  db.query("UPDATE threads SET deleted_at=created_at WHERE id=?").run(deleted);
  const ordinary = thread();
  db.query("UPDATE threads SET title='Research · A question' WHERE id=?").run(ordinary);
  await upgradeSqliteFile(db);
  expect(db.query("SELECT thread_id FROM autoresearch_threads").values()).toEqual([]);
  expect(db.query("SELECT title FROM threads WHERE id=?").values(ordinary)).toEqual([["Research · A question"]]);
});

test("research links enforce both owner boundaries and release only the deleted association", () => {
  using db = new Database(":memory:");
  createSqliteSchema(db);
  const { owner, other, thread, run } = researchThreads(db);
  const id = run({});
  const first = thread();
  const second = thread();
  const anotherProject = randomUUID();
  const anotherRun = randomUUID();
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Other','other')").run(anotherProject, other);
  db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json)
    VALUES(?,?,?,'paused',1,'{}')`).run(other, anotherRun, anotherProject);

  const link = db.query("INSERT INTO autoresearch_threads(owner_user_id,thread_id,run_id,role) VALUES(?,?,?,?)");
  expect(() => link.run(owner, first, anotherRun, "researcher")).toThrow("FOREIGN KEY constraint failed");
  expect(() => link.run(other, first, anotherRun, "researcher")).toThrow("FOREIGN KEY constraint failed");
  expect(() => link.run(owner, first, id, "planner")).toThrow("CHECK constraint failed");
  expect(() => link.run(owner, first, null, "researcher")).toThrow("CHECK constraint failed");
  link.run(owner, first, id, "researcher");
  link.run(owner, second, id, "researcher");
  expect(() => link.run(owner, first, id, "implementer")).toThrow("UNIQUE constraint failed");
  const links = db.query("SELECT thread_id,archive_done FROM autoresearch_threads WHERE owner_user_id=? AND run_id=?");
  db.query("DELETE FROM threads WHERE id=?").run(first);
  expect(links.values(owner, id.toUpperCase())).toEqual([[second, 0]]);
  db.query("DELETE FROM autoresearch_runs WHERE owner_user_id=? AND id=?").run(owner, id);
  expect(links.values(owner, id)).toEqual([]);
  expect(db.query("SELECT id FROM threads WHERE id=?").values(second)).toEqual([[second]]);
});

test("deletion receipts and cleanup retries outlive runs and threads across a restart", async () => {
  const path = join(directory, "cleanup.sqlite");
  const tree = randomUUID();
  const digest = "a".repeat(64);
  const checkpoint = randomUUID() + ":" + "b".repeat(64);
  const due = Date.now() + 60_000;

  const { owner, other, workerId, projectId, id, threadId } = await (async () => {
    using db = new Database(path, { create: true });
    createSqliteSchemaV41(db);
    const { owner, other, config, workerId, thread, run } = researchThreads(db);
    const threadId = thread(tree);
    const id = run({ threadId });
    const { projectId } = config;
    await upgradeSqliteFile(db);

    const schedule = db.query(`INSERT INTO autoresearch_worktrees
      (worktree_id,owner_user_id,thread_id,branch,base_commit,path,next_attempt_at)
      VALUES(?,?,?,'experiment','base',?,?)`);

    expect(() => schedule.run(tree, other, threadId, "trees/" + tree, due)).toThrow("FOREIGN KEY constraint failed");
    schedule.run(tree, owner, threadId, "trees/" + tree, due);

    const clean = db.query(`INSERT INTO autoresearch_cleanup
      (owner_user_id,project_id,worker_id,kind,resource,bytes,root_path) VALUES(?,?,?,?,?,?,'repo')`);

    expect(() => clean.run(owner, projectId, workerId, "workspace", digest, 0)).toThrow("CHECK constraint failed");
    clean.run(owner, projectId, workerId, "asset", digest, 2 ** 33);
    clean.run(owner, projectId, workerId, "scenario", checkpoint, 0);
    expect(() => clean.run(owner, projectId, workerId, "asset", digest, 2 ** 33)).toThrow("UNIQUE constraint failed");
    db.query("INSERT INTO autoresearch_deleted(owner_user_id,id) VALUES(?,?)").run(owner, id);
    db.query("DELETE FROM autoresearch_runs WHERE owner_user_id=? AND id=?").run(owner, id);
    db.query("DELETE FROM threads WHERE id=?").run(threadId);

    return { owner, other, workerId, projectId, id, threadId };
  })();

  using db = new Database(path);
  await upgradeSqliteFile(db);

  const queued = db.query(
    "SELECT worktree_id,thread_id,next_attempt_at FROM autoresearch_worktrees WHERE owner_user_id=?",
  );

  expect(queued.values(owner)).toEqual([[tree, threadId, due]]);
  db.query("DELETE FROM worktrees WHERE id=?").run(tree);
  expect(queued.values(owner)).toEqual([]);
  db.query("DELETE FROM project_workspaces WHERE worker_id=?").run(workerId);
  db.query("DELETE FROM workers WHERE id=?").run(workerId);

  const files = db.query(`SELECT kind,resource,bytes,root_path FROM autoresearch_cleanup
    WHERE owner_user_id=? AND project_id=? AND worker_id=? ORDER BY kind`);

  expect(files.values(owner, projectId, workerId.toUpperCase())).toEqual([
    ["asset", digest, 2 ** 33, "repo"],
    ["scenario", checkpoint, 0, "repo"],
  ]);
  const receipt = db.query("SELECT id FROM autoresearch_deleted WHERE owner_user_id=? AND id=?");
  expect(receipt.values(owner, id.toUpperCase())).toEqual([[id]]);
  expect(receipt.values(other, id)).toEqual([]);

  const start = db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json)
    VALUES(?,?,?,'running',0,'{}')`);

  expect(() => start.run(owner, id, projectId)).toThrow("This research run was deleted");
  const anotherProject = randomUUID();
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Other','other')").run(anotherProject, other);
  expect(start.run(other, id, anotherProject).changes).toBe(1);
});

test("autoresearch lists every active run after restart and rejects stale or cross-owner changes", async () => {
  const path = join(directory, "gateway.sqlite");
  const running = Array.from({ length: 51 }, () => randomUUID());
  const { owner, other, projectId } = await prepareRuns(path, running);
  const row = { id: randomUUID(), projectId, status: "running", revision: 0, stateJson: "{}", cache: new Uint8Array() };
  const next = { ...row, status: "paused", stateJson: '{"score":0.5}', cache: Uint8Array.of(0, 255) };
  const open = sqliteLayer(path, { existing: true });

  await Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* insertResearch(other, row)).toBe(false);
      expect(yield* insertResearch(owner, { ...row, id: row.id.toUpperCase() })).toBe(true);
      expect(yield* insertResearch(owner, next)).toBe(false);
      expect(yield* getResearch(owner, row.id)).toEqual(row);
      expect(yield* getResearch(other, row.id)).toBeUndefined();
      expect(yield* updateResearch(other, next)).toBe(false);
      expect(yield* updateResearch(owner, next)).toBe(true);
      expect(yield* updateResearch(owner, row)).toBe(false);
      expect(yield* getResearch(owner, row.id)).toEqual({ ...next, revision: 1 });
      expect(yield* updateResearch(owner, { ...next, revision: 1, status: "stopped" })).toBe(true);
    }).pipe(Effect.provide(open)),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* getResearch(owner, row.id)).toEqual({ ...next, revision: 2, status: "stopped" });
      expect(yield* listResearch(other, false)).toEqual([]);
      expect(yield* listResearch(other, true)).toEqual([]);
      const active = yield* listResearch(owner, true);
      expect(active.map((run) => run.id)).toEqual(running.toReversed());
      expect(active[0]?.cache).toEqual(new Uint8Array());
      const recent = yield* listResearch(owner, false);
      expect(recent.map((run) => run.id)).toEqual([row.id, ...running.toReversed().slice(0, 49)]);
      expect(recent[0]).toEqual({ ...next, revision: 2, status: "stopped", cache: new Uint8Array() });
    }).pipe(Effect.provide(open)),
  );
});

async function prepareRuns(path: string, running: string[]) {
  using db = new Database(path, { create: true });
  createSqliteSchemaV38(db);
  const ids = project(db);
  await upgradeSqliteFile(db);

  const save =
    db.query(`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json,cache,updated_at)
    VALUES(?,?,?,'running',1,'{}',X'01',?)`);

  db.transaction(() => {
    for (const [i, id] of running.entries()) save.run(ids.owner, id, ids.projectId, sqliteTimestamp(new Date(i)));
  }).immediate();

  return ids;
}
