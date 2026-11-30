import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { create, toJsonString } from "@bufbuild/protobuf";
import { ImportPageSchema, ReadImportPageSchema } from "@canopy/contracts";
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
      JSON.stringify({ branch: "fix", worktreePath: root }),
    );
    add.run("migrating", "Renamed", created, updated, null, null, "{}");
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
  const entry = scan.threads.find((t) => t.nativeId === "new")!;
  expect(entry).toMatchObject({ archived: true, title: "Inspect " + MASK, cwd: root, gitBranch: "fix", turns: 2 });
  const old = scan.threads.find((t) => t.nativeId === "migrating")!;
  expect(old).toMatchObject({ title: "Renamed", turns: 2, cwd: root });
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
    writer.stdin.end();
    await writer.exited;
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
