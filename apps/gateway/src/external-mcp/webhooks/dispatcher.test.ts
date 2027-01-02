import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ManagedRuntime } from "effect";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDirs } from "@canopy/testing";
import { parseObject } from "@canopy/domain/json";
import { openSqliteSchemaFileSnapshot } from "../../../../../packages/db/test/support/sqlite-upgrade-snapshots.ts";
import { upgradeSqliteFile } from "../../../../../packages/db/src/sqlite-schema/upgrade.ts";
import { createSqliteSchema } from "../../../../../packages/db/src/sqlite-schema/index.ts";
import { WebhookService } from "./service.ts";
import type { sendWebhook } from "./http.ts";

const directory = tempDirs();
const receiver = "https://8.8.8.8/private-path?key=private-query";
const sendSignal = new AbortController().signal;

async function fixture(upgrade = false) {
  const file = join(directory("canopy-webhooks-"), "gateway.sqlite");
  const ownerId = crypto.randomUUID();
  const thread = crypto.randomUUID();
  const project = crypto.randomUUID();
  const secretsKey = randomBytes(32);
  const db = upgrade ? openSqliteSchemaFileSnapshot(file, 46) : new Database(file, { create: true });

  if (!upgrade) createSqliteSchema(db);
  db.run("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')", [ownerId]);
  db.run("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Project','project',?)", [project, ownerId]);
  db.run(
    `INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status,title)
    VALUES(?, ?, ?, ?, 'main','gateway','openai','idle','Original')`,
    [thread, project, thread, ownerId],
  );

  if (upgrade) await upgradeSqliteFile(db);
  const archive = db.query("UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now') WHERE id=?");
  const restore = db.query("UPDATE threads SET archived_at=NULL WHERE id=?");

  function open(send: typeof sendWebhook, now = Date.now) {
    const runtime = ManagedRuntime.make(sqliteLayer(file, { existing: true }));
    const service = new WebhookService({ ownerId, runtime, secretsKey, send, now, retryMs: 60_000 });

    return {
      service,
      async [Symbol.asyncDispose]() {
        await service.close();
        await runtime.dispose();
      },
    };
  }

  return {
    db,
    open,
    thread,
    ownerId,
    archive: () => archive.run(thread),
    restore: () => restore.run(thread),
    [Symbol.dispose]: () => db.close(),
  };
}

async function untilStored(db: Database, predicate: string) {
  const query = db.query("SELECT 1 FROM external_mcp_deliveries WHERE " + predicate);
  const deadline = AbortSignal.timeout(3000);

  while (!query.get()) {
    deadline.throwIfAborted();
    await Bun.sleep(5);
  }
}

const input = { name: "Notify", url: receiver, events: ["thread.archived"] } as const;

test("v46 upgrade retains existing threads and retries an encrypted, immutable delivery after restart", async () => {
  using state = await fixture(true);
  const { db, open } = state;
  expect(db.query("SELECT id FROM threads").values()).toEqual([[state.thread]]);
  const bodies: string[] = [];
  const now = Date.now();
  {
    await using gateway = open(
      async ({ body }) => {
        bodies.push(body);

        return 503;
      },
      () => now,
    );

    const result = await gateway.service.create(
      undefined,
      { ...input, oneShot: true, filters: { createdByMcp: false } },
      sendSignal,
    );

    expect(JSON.stringify(result.webhook)).not.toContain("private");

    const credentials = db
      .query<{ url_encrypted: Uint8Array; secret_encrypted: Uint8Array }, []>(
        "SELECT url_encrypted,secret_encrypted FROM external_mcp_webhooks",
      )
      .get();

    expect(credentials).toBeDefined();
    expect(Buffer.from(credentials!.url_encrypted).includes("private")).toBe(false);
    expect(Buffer.from(credentials!.secret_encrypted).includes(result.secret!)).toBe(false);
    state.archive();
    gateway.service.start(() => true);
    await untilStored(db, "attempt_count=1 AND status_code=503 AND next_attempt_ms IS NOT NULL");
  }

  expect(bodies).toHaveLength(1);
  expect(parseObject(bodies[0]!)["thread"]).toMatchObject({ title: "Original" });

  const [stored] = db
    .query("SELECT instr(body_encrypted,'Original'),next_attempt_ms FROM external_mcp_deliveries")
    .values();

  expect(stored).toEqual([0, now + 60_000]);
  db.run("UPDATE threads SET title='Edited'");
  state.restore();
  state.archive();

  await using restarted = open(
    async ({ body }) => {
      bodies.push(body);

      return 200;
    },
    () => now + 60_001,
  );

  restarted.service.start(() => true);
  await untilStored(db, "status_code=200 AND next_attempt_ms IS NULL");
  expect(bodies).toEqual([bodies[0]!, bodies[0]!]);
  expect(db.query("SELECT enabled FROM external_mcp_webhooks").values()).toEqual([[0]]);
  expect(db.query("SELECT attempt_count,body_encrypted FROM external_mcp_deliveries").values()).toEqual([[2, null]]);
});

test("rollbacks do not enqueue, repeated archives are ignored, and a saturated receiver retains bounded receipts", async () => {
  using state = await fixture();
  const { db, open, thread } = state;
  await using gateway = open(async () => 204);
  await gateway.service.create(undefined, input, sendSignal);
  db.run("BEGIN IMMEDIATE");
  state.archive();
  db.run("ROLLBACK");
  expect(db.query("SELECT id FROM external_mcp_deliveries").values()).toEqual([]);
  db.transaction(() => {
    for (let i = 0; i < 190; i++) {
      state.archive();
      state.archive();
      state.restore();
    }
  }).immediate();
  expect(db.query("SELECT count(*) FROM external_mcp_deliveries WHERE next_attempt_ms IS NOT NULL").values()).toEqual([
    [128],
  ]);
  expect(
    db
      .query("SELECT error,count(*) FROM external_mcp_deliveries WHERE next_attempt_ms IS NULL GROUP BY error")
      .values(),
  ).toEqual([["Queue full", 50]]);
  expect(db.query("SELECT archived_at FROM threads WHERE id=?").values(thread)).toEqual([[null]]);
});

test("changing a destination discards earlier jobs without disclosing their bodies or bearer credential", async () => {
  using state = await fixture();
  const { db, open } = state;
  const calls: string[] = [];

  await using gateway = open(async ({ url }) => {
    calls.push(url);

    return 204;
  });

  await gateway.service.create(undefined, { ...input, authType: "bearer" }, sendSignal);
  const webhookId = db.query<{ id: string }, []>("SELECT id FROM external_mcp_webhooks").get()!.id;
  state.archive();
  const url = "https://1.1.1.1/new";
  await expect(gateway.service.update(undefined, { webhookId, url }, sendSignal)).rejects.toThrow("bearer token");
  expect(db.query("SELECT count(*) FROM external_mcp_deliveries").values()).toEqual([[1]]);
  await gateway.service.update(undefined, { webhookId, url, secret: crypto.randomUUID() }, sendSignal);
  expect(db.query("SELECT count(*) FROM external_mcp_deliveries").values()).toEqual([[0]]);
  state.restore();
  state.archive();
  gateway.service.start(() => true);
  await untilStored(db, "status_code=204");
  expect(calls).toEqual([url]);
});

test("delayed deliveries stay bound to the original turn and archive, and recheck the provider filter", async () => {
  using state = await fixture();
  const { db, open, thread, ownerId } = state;
  const calls: string[] = [];

  await using gateway = open(async ({ body }) => {
    const data = parseObject(body);
    calls.push(String(data["event"]) + " " + String(data["finalMessage"]));

    return 204;
  });

  const events = ["turn.completed", "thread.archived"] as const;
  await gateway.service.create(undefined, { ...input, events, filters: { providers: ["openai"] } }, sendSignal);
  await gateway.service.create(undefined, { ...input, events }, sendSignal);

  function finishTurn(ordinal: number, text: string) {
    const turn = crypto.randomUUID();
    db.run(
      `INSERT INTO turns(id,thread_id,ordinal,trigger,input,status,last_seq,author_user_id)
      VALUES(?,?,?,'user','{}','running',?,?)`,
      [turn, thread, ordinal, ordinal, ownerId],
    );
    db.run(
      `INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES(?,?,?,'agent_message','completed',?,?,?)`,
      [thread, turn, turn, JSON.stringify({ agentMessage: { text, phase: "final_answer" } }), ordinal, ordinal],
    );
    db.run("UPDATE threads SET last_seq=? WHERE id=?", [ordinal, thread]);
    db.run("UPDATE turns SET status='completed' WHERE id=?", [turn]);
  }

  finishTurn(1, "First");
  state.archive();
  state.restore();
  // Keep the queued records to exercise dispatch-time checks independently of cancellation on an API edit.
  db.run(
    `UPDATE external_mcp_webhooks SET filters='{"providers":["anthropic"]}' WHERE filters->'providers' IS NOT NULL`,
  );
  finishTurn(2, "Second");
  expect(db.query("SELECT count(*) FROM external_mcp_deliveries").values()).toEqual([[5]]);
  gateway.service.start(() => true);
  await untilStored(db, "NOT EXISTS (SELECT 1 FROM external_mcp_deliveries WHERE next_attempt_ms IS NOT NULL)");
  expect(calls).toEqual(["turn.completed First", "thread.archived First", "turn.completed Second"]);
});
