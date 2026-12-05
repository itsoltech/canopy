import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { create, toJsonString } from "@bufbuild/protobuf";
import { ImportPageSchema, ReadImportPageSchema } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { tempDirs } from "@canopy/testing";
import { mkdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { treeFingerprint } from "./fixtures/install.ts";
import { MASK } from "./masking.ts";
import { readImportPage } from "./pages.ts";
import { t3ImportHome } from "./scan-t3.ts";
import { WorkerImport } from "./service.ts";

const temp = tempDirs();
const secret = "synthetic-private-import-key";
const created = "2026-11-22T08:00:00.000Z";
const updated = "2026-11-22T08:01:00.000Z";

function fixture() {
  const root = temp("canopy-import-t3-");
  const t3 = t3ImportHome(root, { T3CODE_HOME: join(root, "custom") });
  mkdirSync(t3, { recursive: true });
  writeFileSync(
    join(t3, "settings.json"),
    JSON.stringify({
      providerInstances: {
        codex: { driver: "codex", environment: [{ name: "API_TOKEN", value: secret, sensitive: true }] },
        work: { driver: "claudeAgent" },
        research: { driver: "acpRegistry", config: { agentId: "gemini", source: "registry" } },
      },
    }),
  );

  const service = new WorkerImport({
    homes: () => ({ claude: join(root, "claude"), codex: join(root, "codex"), grok: join(root, "grok"), t3 }),
    config: () => undefined,
    dataDir: join(root, "worker"),
  });

  return { root, t3, service, v1: join(t3, "state.sqlite"), v2: join(t3, "statev2.sqlite") };
}

// Columns used by T3's migrations 005, 017 and 055. V2 holds legacy projections during its lazy cutover.
function legacy(db: Database, cwd: string) {
  db.exec(`CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY,workspace_root TEXT);
    CREATE TABLE projection_threads (thread_id TEXT PRIMARY KEY,project_id TEXT,title TEXT,branch TEXT,worktree_path TEXT,
      created_at TEXT,updated_at TEXT,deleted_at TEXT);
    CREATE TABLE projection_thread_messages (message_id TEXT PRIMARY KEY,thread_id TEXT,role TEXT,text TEXT,
      is_streaming INTEGER,created_at TEXT,updated_at TEXT);`);
  db.query("INSERT INTO projection_projects VALUES('project',?)").run(cwd);

  const add = (id: string) => {
    db.query("INSERT INTO projection_threads VALUES(?,'project',?,NULL,NULL,?,?,NULL)").run(id, id, created, updated);
    const insert = db.query("INSERT INTO projection_thread_messages VALUES(?,?,'user',?,0,?,?)");
    insert.run(id + "-1", id, "Older prompt", created, created);
    insert.run(id + "-2", id, "Latest prompt", updated, updated);
  };

  return add;
}

function current(db: Database) {
  db.exec(`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY,project_id TEXT,title TEXT,
      created_at TEXT,updated_at TEXT,archived_at TEXT,deleted_at TEXT,payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_messages (message_id TEXT PRIMARY KEY, thread_id TEXT, role TEXT,
      streaming INTEGER,created_at TEXT,updated_at TEXT,payload_json TEXT,run_id TEXT);
    CREATE TABLE orchestration_v2_legacy_imports(thread_id TEXT PRIMARY KEY,transcript_imported_at TEXT);`);
  const add = db.query("INSERT INTO orchestration_v2_projection_threads VALUES(?,'project',?,?,?,?,?,?)");
  const msg = db.query("INSERT INTO orchestration_v2_projection_messages VALUES(?,?,?,0,?,?,?,NULL)");

  const message = (thread: string, id: string, role: string, text: string, at: string) =>
    msg.run(id, thread, role, at, at, JSON.stringify({ text }));

  return { add, message };
}

test("imports current and lazy legacy projections, keeping one thread across stores and checking its text on each page", async () => {
  const { root, t3, service, v1, v2 } = fixture();

  {
    using old = new Database(v1, { create: true });
    const add = legacy(old, root);

    for (const id of ["old-only", "migrating", "gone"]) add(id);
    old.exec(
      "CREATE TABLE projection_thread_sessions (thread_id TEXT PRIMARY KEY, provider_instance_id TEXT, provider_name TEXT)",
    );
    old.exec("INSERT INTO projection_thread_sessions VALUES ('old-only', 'research', 'acpRegistry')");
  }

  {
    using db = new Database(v2, { create: true });
    legacy(db, root)("migrating");
    const { add, message } = current(db);
    add.run(
      "new",
      "Inspect " + secret,
      created,
      updated,
      updated,
      null,
      JSON.stringify({
        branch: "fix",
        worktreePath: root,
        providerInstanceId: "work",
        modelSelection: { instanceId: "work", model: "sonnet" },
      }),
    );
    add.run(
      "migrating",
      "Renamed",
      created,
      updated,
      null,
      null,
      JSON.stringify({ modelSelection: { instanceId: "unknown", model: "claude" } }),
    );
    add.run("gone", "Deleted", created, updated, null, updated, "{}");
    db.run("INSERT INTO orchestration_v2_legacy_imports VALUES('migrating',NULL)");
    message("migrating", "last-only", "user", "Latest prompt", updated);
    message("new", "a", "user", "Find " + secret, created);
    message("new", "b", "assistant", "Found " + secret, created);
    message("new", "c", "user", "Follow up", updated);
    message("new", "d", "assistant", "Finished", updated);
    message("new", "e", "system", "Internal event", updated);
  }

  const before = treeFingerprint(t3);
  const scan = await service.scan(["t3"]);
  expect(scan.skipped).toBe(0);
  expect(scan.threads.map((t) => t.nativeId).sort()).toEqual(["migrating", "new", "old-only"]);
  expect(scan.threads.find((t) => t.nativeId === "old-only")).toMatchObject({
    sourceAgent: "gemini",
    sourceInstance: "research",
  });
  const entry = scan.threads.find((t) => t.nativeId === "new")!;
  expect(entry).toMatchObject({ archived: true, title: "Inspect " + MASK, cwd: root, gitBranch: "fix", turns: 2 });
  expect(entry).toMatchObject({ sourceAgent: "claude", sourceModel: "sonnet", sourceInstance: "work" });
  const old = scan.threads.find((t) => t.nativeId === "migrating")!;
  expect(old).toMatchObject({ title: "Renamed", turns: 2, cwd: root, sourceAgent: "", sourceModel: "" });
  const threadId = crypto.randomUUID();

  const read = (item: typeof entry, cursor = "") =>
    readImportPage(
      service,
      create(ReadImportPageSchema, {
        sourceKey: item.sourceKey,
        snapshot: item.snapshot,
        threadId,
        cursor,
        maxBytes: 1,
      }),
    );

  expect(read(old).turns[0]?.prompt).toBe("Older prompt");
  const first = read(entry);
  expect(first.done).toBe(false);
  expect(first.turns.map((turn) => turn.prompt)).toEqual(["Find " + MASK]);
  const json = toJsonString(ImportPageSchema, first);
  expect(json).toContain("Found " + MASK);
  expect(json).not.toContain(secret);
  expect(treeFingerprint(t3)).toBe(before);

  {
    using db = new Database(v2);
    db.run("UPDATE projection_thread_messages SET text='Other change' WHERE message_id='migrating-2'");
  }

  const last = read(entry, first.nextCursor);
  expect(last.done).toBe(true);
  expect(last.turns.map((turn) => turn.prompt)).toEqual(["Follow up"]);
  expect(toJsonString(ImportPageSchema, last)).not.toContain("Internal event");
  expect(last.bytesRead).toBe(entry.bytes);
  expect(read(entry, last.nextCursor)).toMatchObject({
    done: true,
    turns: [],
    nextCursor: last.nextCursor,
    bytesRead: entry.bytes,
  });
  expect(() => read(entry, String(Number(last.nextCursor) + 1))).toThrow("not valid for this thread");

  {
    using db = new Database(v2);
    // A same-length rewrite even without a fresh revision timestamp cannot silently splice pages.
    db.query("UPDATE orchestration_v2_projection_messages SET payload_json=? WHERE message_id='d'").run(
      JSON.stringify({ text: "Altered!" }),
    );
  }

  expect(() => read(entry, first.nextCursor)).toThrow("source changed since the scan");
});

test("reads committed WAL messages without writing source files and refuses linked SQLite sidecars at every read", async () => {
  const { root, t3, service, v1 } = fixture();

  {
    using db = new Database(v1, { create: true });
    legacy(db, root)("active");
  }

  // A separate process owns the live database, just as T3 would. SQLite connections in one process share a WAL-index mapping.
  const writer = Bun.spawn(
    [
      process.execPath,
      "-e",
      `
    import { Database } from "bun:sqlite";
    using db = new Database(process.argv[1]);
    db.exec("PRAGMA journal_mode=WAL; UPDATE projection_thread_messages SET text='Committed WAL' WHERE message_id='active-1'");
    console.log("committed");
    await Bun.stdin.text();
  `,
      v1,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "inherit" },
  );

  try {
    const reader = writer.stdout.getReader();

    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toContain("committed");
    } finally {
      reader.releaseLock();
    }

    const before = treeFingerprint(t3);
    const entry = (await service.scan(["t3"])).threads[0]!;

    const command = create(ReadImportPageSchema, {
      sourceKey: entry.sourceKey,
      snapshot: entry.snapshot,
      threadId: crypto.randomUUID(),
    });

    expect(readImportPage(service, command).turns[0]?.prompt).toBe("Committed WAL");
    expect(treeFingerprint(t3)).toBe(before);
  } finally {
    try {
      await writer.stdin.end();
    } finally {
      await writer.exited;
    }
  }

  const entry = (await service.scan(["t3"])).threads[0]!;

  const command = create(ReadImportPageSchema, {
    sourceKey: entry.sourceKey,
    snapshot: entry.snapshot,
    threadId: crypto.randomUUID(),
  });

  const elsewhere = join(root, "outside");
  writeFileSync(elsewhere, "outside");
  const moved = join(root, "original");
  renameSync(v1, moved);

  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    if (suffix === "-wal") renameSync(moved, v1);
    symlinkSync(elsewhere, v1 + suffix);
    expect(() => readImportPage(service, command)).toThrow("Could not read the T3 thread");
    expect((await service.scan(["t3"])).threads).toHaveLength(0);
    unlinkSync(v1 + suffix);
  }
});

test("a fork reads its inherited timeline through the named parent run, including nested forks and child messages", async () => {
  const { service, root, v2 } = fixture();
  {
    using db = new Database(v2, { create: true });
    legacy(db, root);
    const { message } = current(db);

    db.exec(`
      ALTER TABLE orchestration_v2_projection_threads ADD COLUMN fork_run_ids_json TEXT;
      CREATE TABLE orchestration_v2_projection_runs (run_id TEXT PRIMARY KEY,thread_id TEXT,ordinal INTEGER,
        status TEXT,completed_at TEXT,payload_json TEXT);
      CREATE TABLE orchestration_v2_projection_context_transfers(source_thread_id TEXT,target_thread_id TEXT,type TEXT,status TEXT,payload_json TEXT);
      CREATE TABLE orchestration_v2_projection_turn_items(turn_item_id TEXT PRIMARY KEY,thread_id TEXT,run_id TEXT,
        ordinal INTEGER,type TEXT,updated_at TEXT,payload_json TEXT);
    `);
    const add = db.query("INSERT INTO orchestration_v2_projection_threads VALUES(?,'project',?,?,?,NULL,NULL,?,?)");
    add.run("parent", "Parent", created, updated, "{}", null);

    const fork = (id: string, parent: string, through: string, members: string[] | null, sideChat = false) => {
      const payload = {
        lineage: { parentThreadId: parent, relationshipToParent: "fork", sideChat },
        forkedFrom: { type: "run", threadId: parent, runId: through },
      };

      add.run(id, id, created, updated, JSON.stringify(payload), members && JSON.stringify(members));
    };

    const run = (owner: string, id: string, ordinal: number, text: string) => {
      db.query("INSERT INTO orchestration_v2_projection_runs VALUES(?,?,?,'completed',?,'{}')").run(
        id,
        owner,
        ordinal,
        created,
      );
      db.query("INSERT INTO orchestration_v2_projection_turn_items VALUES(?,?,?,?,'user_message',?,?)").run(
        "item-" + id,
        owner,
        id,
        ordinal,
        created,
        JSON.stringify({ text, startedAt: created, inputIntent: "turn_start" }),
      );
    };

    run("parent", "r1", 1, "Shared prompt");
    run("parent", "r2", 2, "Excluded by membership");
    run("parent", "r3", 3, "At the fork point");
    run("parent", "r4", 4, "Later parent message");
    run("child", "r5", 1, "Child prompt");
    db.query(
      "INSERT INTO orchestration_v2_projection_turn_items VALUES('item-r1-answer','parent','r1',1,'assistant_message',?,?)",
    ).run(created, JSON.stringify({ text: "Shared answer", startedAt: created }));
    fork("child", "parent", "r3", ["r1", "r3", "r4"]);
    fork("leaf", "child", "r5", ["r5"]);
    db.query(
      "INSERT INTO orchestration_v2_projection_context_transfers VALUES('child','leaf','fork','resolved_native',?)",
    ).run(JSON.stringify({ resolution: { strategy: "native_fork" }, sourcePoint: { threadId: "child", runId: "r5" } }));
    fork("older-fork", "parent", "r3", null);
    db.exec(
      "UPDATE orchestration_v2_projection_runs SET status='rolled_back',completed_at='2026-11-20T00:00:00Z' WHERE run_id='r2'",
    );
    message("child", "local-child", "user", "Child prompt", updated);
    fork("side", "parent", "r1", ["r1"], true);
    fork("portable", "parent", "r1", ["r1"]);
    db.query(
      "INSERT INTO orchestration_v2_projection_context_transfers VALUES('parent','portable','fork','consumed',?)",
    ).run(JSON.stringify({ resolution: { strategy: "portable_context" } }));
    fork("portable-local", "parent", "r1", ["r1"]);
    db.exec(
      "INSERT INTO orchestration_v2_projection_context_transfers SELECT source_thread_id,'portable-local',type,status,payload_json FROM orchestration_v2_projection_context_transfers WHERE target_thread_id='portable'",
    );
    message("portable-local", "portable-user", "user", "Local only", updated);
    fork("unavailable", "deleted", "deleted-run", ["deleted-run"]);
    add.run("deleted", "Deleted parent", created, updated, "{}", null);
    db.exec("UPDATE orchestration_v2_projection_threads SET deleted_at=updated_at WHERE thread_id='deleted'");
    run("deleted", "deleted-run", 1, "Deleted parent text");
    fork("cross-project", "parent", "r1", ["r1"]);
    db.exec(
      "INSERT INTO projection_projects VALUES('other','/other'); UPDATE orchestration_v2_projection_threads SET project_id='other' WHERE thread_id='cross-project'",
    );
    fork("cycle", "cycle", "unused", null);
  }

  const scan = await service.scan(["t3"]);
  expect(scan.skipped).toBe(0);

  const read = (id: string, cursor = "", maxBytes = 0) => {
    const entry = scan.threads.find((t) => t.nativeId === id)!;

    return readImportPage(
      service,
      create(ReadImportPageSchema, {
        sourceKey: entry.sourceKey,
        snapshot: entry.snapshot,
        threadId: "fa79988e-bd3a-4481-8d87-c025de7bbe0f",
        cursor,
        maxBytes,
      }),
    );
  };

  const prompts = ["Shared prompt", "At the fork point", "Child prompt"];
  expect(read("leaf").turns.map((t) => t.prompt)).toEqual(prompts);
  expect(toJsonString(ImportPageSchema, read("leaf"))).toContain("Shared answer");
  expect(read("child").turns.map((t) => t.prompt)).toEqual(prompts);
  expect(read("older-fork").turns.map((t) => t.prompt)).toEqual(["Shared prompt", "At the fork point"]);
  expect(read("portable-local").turns.map((t) => t.prompt)).toEqual(["Local only"]);
  expect(scan.threads.find((t) => t.nativeId === "portable-local")?.format).toBe("partial-fork");
  expect(read("side").turns).toHaveLength(0);

  for (const id of ["unavailable", "cross-project", "cycle", "portable"]) {
    expect(scan.threads.find((t) => t.nativeId === id)?.format).toBe("partial-fork");
    expect(read(id)).toMatchObject({
      turns: [],
      done: true,
      warnings: [expect.stringContaining("inherited conversation is unavailable")],
    });
  }

  const first = read("leaf", "", 1);
  expect(first.turns.map((t) => t.prompt)).toEqual(["Shared prompt"]);

  {
    using db = new Database(v2);
    db.query("UPDATE orchestration_v2_projection_turn_items SET payload_json=? WHERE run_id='r4'").run(
      JSON.stringify({ text: "Changed after fork" }),
    );
  }

  expect(read("leaf", first.nextCursor).turns.map((t) => t.prompt)).toEqual(prompts.slice(1));

  {
    using db = new Database(v2);
    db.query("UPDATE orchestration_v2_projection_turn_items SET payload_json=? WHERE run_id='r1'").run(
      JSON.stringify({ text: "Changed before fork" }),
    );
  }

  expect(() => read("leaf", first.nextCursor)).toThrow("source changed since the scan");
});

test("T3 tool results, nested steps and steer messages retain their run and change the fork snapshot only within its prefix", async () => {
  const { service, root, v2 } = fixture();
  {
    using db = new Database(v2, { create: true });
    legacy(db, root);
    const { add, message } = current(db);
    add.run("rich", "Parent", created, updated, null, null, "{}");
    add.run(
      "branch",
      "Copy",
      created,
      updated,
      null,
      null,
      JSON.stringify({
        forkedFrom: { type: "run", threadId: "rich", runId: "first" },
        lineage: { relationshipToParent: "fork", parentThreadId: "rich" },
      }),
    );
    db.exec(`ALTER TABLE orchestration_v2_projection_threads ADD COLUMN fork_run_ids_json TEXT;
      UPDATE orchestration_v2_projection_threads SET fork_run_ids_json='["first"]' WHERE thread_id='branch';
      CREATE TABLE orchestration_v2_projection_context_transfers(source_thread_id,target_thread_id,type,status,payload_json);
      CREATE TABLE orchestration_v2_projection_runs(run_id TEXT PRIMARY KEY,thread_id,ordinal,status,completed_at,payload_json);
      CREATE TABLE orchestration_v2_projection_subagents(subagent_id TEXT PRIMARY KEY,thread_id,run_id,payload_json);
      CREATE TABLE orchestration_v2_projection_checkpoints(checkpoint_id TEXT PRIMARY KEY,thread_id,run_id,payload_json);
      INSERT INTO orchestration_v2_projection_subagents VALUES('sub','rich','first','{"prompt":"Investigate","result":"Fixed"}');
      INSERT INTO orchestration_v2_projection_checkpoints VALUES('point','rich','latest','{"files":[{"path":"other-run-file"}]}');
      CREATE TABLE orchestration_v2_projection_run_attempts(attempt_id TEXT PRIMARY KEY,thread_id,run_id,root_node_id,status);
      CREATE TABLE orchestration_v2_projection_provider_turns(provider_turn_id TEXT PRIMARY KEY,thread_id,run_attempt_id,node_id,ordinal,payload_json);
      INSERT INTO orchestration_v2_projection_run_attempts VALUES('attempt','rich','first','root','completed');
      CREATE TABLE orchestration_v2_projection_turn_items(turn_item_id TEXT PRIMARY KEY,thread_id,run_id,node_id,ordinal,type,status,
        updated_at,parent_item_id,provider_turn_id,payload_json);`);
    const run = db.query("INSERT INTO orchestration_v2_projection_runs VALUES(?,'rich',?,?,?,?)");
    run.run(
      "first",
      1,
      "failed",
      updated,
      JSON.stringify({
        startedAt: created,
        modelSelection: { model: "model-a" },
        activeAttemptId: "attempt",
        output: { value: { result: "CI checked" } },
      }),
    );
    run.run("latest", 2, "completed", updated, "{}");
    const native = db.query("INSERT INTO orchestration_v2_projection_provider_turns VALUES(?,'rich','attempt',?,?,?)");
    native.run(
      "native-observed",
      "root",
      1,
      JSON.stringify({
        model: "model-observed",
        nativeTurnRef: { nativeId: "upstream-turn" },
        turnTokenUsage: { usageScope: "main_agent", usageStatus: "complete", inputTokens: 162, outputTokens: 20 },
      }),
    );
    native.run(
      "native-child",
      "child",
      2,
      JSON.stringify({ model: "child-model", nativeTurnRef: { nativeId: "other-turn" } }),
    );
    message("rich", "msg", "user", "Inspect the logs", created);
    db.exec("UPDATE orchestration_v2_projection_messages SET run_id='first' WHERE message_id='msg'");

    const put = db.query(
      "INSERT INTO orchestration_v2_projection_turn_items VALUES(?,'rich',?,'root',?,?,?,?,?,'native-turn',?)",
    );

    let ordinal = 0;

    const item = (
      id: string,
      type: string,
      body: JsonObject,
      parent: string | null = null,
      status = "completed",
      runId = "first",
    ) => put.run(id, runId, ++ordinal, type, status, updated, parent, JSON.stringify(body));

    item("i-msg", "user_message", { messageId: "msg", text: "", textOmitted: true, inputIntent: "turn_start" });
    item("later", "dynamic_tool", { toolName: "late-tool", output: "Outside snapshot" }, null, "completed", "latest");
    item("reason", "reasoning", { text: "Check both failures" });
    item("tool", "dynamic_tool", { toolName: "logs", input: { query: secret }, output: { matches: 3 } });
    item(
      "cmd",
      "command_execution",
      { input: "check", output: "status " + secret, exitCode: 1, startedAt: created, completedAt: updated },
      "tool",
      "failed",
    );
    item("edit", "file_change", {
      fileName: "new.ts",
      changes: [{ oldPath: "old.ts", path: "new.ts", operation: "move" }],
      diffStr: "-old\n+new",
    });
    item("plan", "proposed_plan", { markdown: "## Diagnosis" });
    item("tasks", "todo_list", { explanation: "Follow up", steps: [{ text: "Inspect", status: "running" }] });
    item("steer", "user_message", {
      messageId: "steer-id",
      text: "Check only CI",
      inputIntent: "steer",
      modelSwitch: { from: { model: "model-a" }, to: { model: "model-b" } },
    });
    item("reply", "assistant_message", { messageId: "reply-id", text: "Found one failure", phase: "final_answer" });
    item("error", "error", { failure: { class: "provider_error", message: "Run failed" } }, null, "failed");
    item("secret", "secret_request", { label: "Service login", secretStatus: "saved", value: "private-card-value" });
    item("agent", "subagent", { subagentId: "sub", driver: "codex", promptOmitted: true, resultOmitted: true });
    item("point-card", "checkpoint", { checkpointId: "point", filesOmitted: true, files: [] });
  }

  const scan = await service.scan(["t3"]);
  const thread = scan.threads.find((t) => t.nativeId === "branch")!;
  expect(thread.turns).toBe(1);
  const target = crypto.randomUUID();

  const read = (entry: typeof thread, cursor = "") =>
    readImportPage(
      service,
      create(ReadImportPageSchema, {
        sourceKey: entry.sourceKey,
        snapshot: entry.snapshot,
        threadId: target,
        cursor,
        maxBytes: 1,
      }),
    );

  const main = scan.threads.find((t) => t.nativeId === "rich")!;
  expect(main.turns).toBe(2);
  const page = read(thread);
  const first = page.turns[0]!;
  expect(first).toMatchObject({
    prompt: "Inspect the logs",
    model: "model-observed",
    providerTurnRef: "upstream-turn",
    status: "failed",
    error: "Run failed",
  });
  const items = first.events.flatMap((e) => (e.body.case === "itemCompleted" ? [e.body.value.item!] : []));
  expect(items.map((i) => i.content.case)).toEqual([
    "reasoning",
    "toolCall",
    "commandExecution",
    "fileChange",
    "plan",
    "plan",
    "providerItem",
    "userMessage",
    "agentMessage",
    "providerItem",
    "providerItem",
    "subagent",
    "providerItem",
    "providerItem",
    "providerItem",
  ]);
  expect(items[1]?.content.value).toMatchObject({
    inputJson: JSON.stringify({ query: MASK }),
    output: '{"matches":3}',
  });
  expect(items[2]?.parentItemId).toBe(items[1]?.itemId);
  expect(items[2]?.content.value).toMatchObject({
    command: "check",
    output: "status " + MASK,
    exitCode: 1,
    durationMs: 60000n,
  });
  expect(items[3]?.content.value).toMatchObject({
    changes: [{ path: "old.ts", kind: "move", movePath: "new.ts", diff: "-old\n+new" }],
  });
  expect(items[5]?.content.value).toMatchObject({ steps: [{ text: "Inspect", status: "in_progress" }] });
  expect(items[6]?.content.value).toMatchObject({ type: "t3.model_switch" });
  expect(items[8]?.content.value).toMatchObject({ text: "Found one failure", phase: "final_answer" });
  const json = toJsonString(ImportPageSchema, page);
  expect(json).not.toContain("private-card-value");
  expect(json).not.toContain("other-run-file");
  expect(items.find((i) => i.content.case === "subagent")?.content.value).toMatchObject({
    prompt: "Investigate",
    result: "Fixed",
  });
  expect(items.at(-2)?.content.value).toMatchObject({
    type: "t3.run_output",
    json: '{"value":{"result":"CI checked"}}',
  });
  const ended = first.events.at(-1)?.body;
  expect(ended?.case === "turnFinished" && ended.value.usage).toMatchObject({ inputTokens: 162n, outputTokens: 20n });
  expect(json).not.toContain(secret);
  expect(json).not.toContain("Outside snapshot");
  const prefix = read(main);
  expect(read(main, prefix.nextCursor).turns[0]?.prompt).toBe("");
  expect(() => read(main, "2")).toThrow("turn boundary");
  {
    using db = new Database(v2);
    db.run(
      "UPDATE orchestration_v2_projection_turn_items SET payload_json=json_set(payload_json,'$.output','Revised') WHERE turn_item_id='later'",
    );
  }

  expect(read(thread).turns[0]?.turnId).toBe(first.turnId);
  {
    using db = new Database(v2);
    db.run(
      "UPDATE orchestration_v2_projection_turn_items SET payload_json=json_set(payload_json,'$.output.matches',4) WHERE turn_item_id='tool'",
    );
  }

  expect(() => read(thread)).toThrow("source changed since the scan");
});

test("legacy T3 joins tool lifecycles, saved plans, reasoning and checkpoints to the source turn", async () => {
  const { service, root, v1 } = fixture();
  {
    using db = new Database(v1, { create: true });
    legacy(db, root)("older");
    db.exec(`DELETE FROM projection_thread_messages WHERE message_id='older-2';
      ALTER TABLE projection_thread_messages ADD COLUMN turn_id TEXT;
      CREATE TABLE projection_thread_activities(activity_id TEXT PRIMARY KEY,thread_id,turn_id,tone,kind,summary,payload_json,created_at,sequence);
      CREATE TABLE projection_thread_proposed_plans(plan_id TEXT PRIMARY KEY,thread_id,turn_id,plan_markdown,created_at,updated_at);
      CREATE TABLE projection_turns(row_id INTEGER PRIMARY KEY,thread_id,turn_id,pending_message_id,assistant_message_id,state,requested_at,started_at,completed_at,checkpoint_ref,checkpoint_status,checkpoint_files_json);`);
    db.query(
      "INSERT INTO projection_turns VALUES(1,'older','old-turn','older-1','reply','completed',?,?,?,'ref','ready',?)",
    ).run(
      created,
      created,
      updated,
      JSON.stringify([{ path: "src/lib.ts", kind: "modified", additions: 3, deletions: 1 }]),
    );
    const work = "2026-11-22T08:00:20.000Z";
    db.query(
      "INSERT INTO projection_thread_messages VALUES('why','older','reasoning','Look for the lost commit',0,?,?,'old-turn')",
    ).run(work, work);

    const activity = db.query(
      "INSERT INTO projection_thread_activities VALUES(?,'older','old-turn','tool',?,'Search log',?,?,?)",
    );

    activity.run(
      "start",
      "tool.started",
      JSON.stringify({
        toolCallId: "log",
        itemType: "mcp_tool_call",
        data: { item: { tool: "search", server: "local", arguments: { query: secret } } },
      }),
      work,
      1,
    );
    activity.run(
      "end",
      "tool.completed",
      JSON.stringify({
        toolCallId: "log",
        itemType: "mcp_tool_call",
        data: {
          item: { tool: "search", server: "local", result: { content: "4 matches" } },
        },
      }),
      work,
      2,
    );
    db.query("INSERT INTO projection_thread_proposed_plans VALUES('plan','older','old-turn','## Restore',?,?)").run(
      work,
      work,
    );
    db.query(
      "INSERT INTO projection_thread_messages VALUES('reply','older','assistant','Restored.',0,?,?,'old-turn')",
    ).run(updated, updated);
  }

  const entry = (await service.scan(["t3"])).threads[0]!;
  expect(entry.turns).toBe(1);

  const page = readImportPage(
    service,
    create(ReadImportPageSchema, {
      sourceKey: entry.sourceKey,
      snapshot: entry.snapshot,
      threadId: crypto.randomUUID(),
    }),
  );

  expect(page.turns[0]).toMatchObject({ prompt: "Older prompt", providerTurnRef: "old-turn", status: "completed" });

  const items = page.turns[0]!.events.flatMap((e) =>
    e.body.case === "itemCompleted" ? [e.body.value.item!.content] : [],
  );

  expect(items.map((c) => c.case)).toEqual(["reasoning", "toolCall", "plan", "agentMessage", "providerItem"]);
  expect(items[1]?.value).toMatchObject({
    name: "search",
    server: "local",
    inputJson: JSON.stringify({ query: MASK }),
    output: '{"content":"4 matches"}',
  });
  expect(items[4]?.value).toMatchObject({ type: "t3.checkpoint", json: expect.stringContaining("src/lib.ts") });
});
