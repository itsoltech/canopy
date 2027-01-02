import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import {
  createSqliteSchema,
  createSqliteSchemaV21,
  createSqliteSchemaV45,
} from "../../../packages/db/src/sqlite-schema/index.ts";
import { upgradeSqliteFile } from "../../../packages/db/src/sqlite-schema/upgrade.ts";
import { canonicalUuid } from "../../../packages/db/src/sqlite-schema/json.ts";
import { compactStorage } from "../src/maintenance/storage-compaction.ts";
import { pruneStorage } from "../src/maintenance/storage.ts";

const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const old = "2001-02-03T04:05:06.123456Z";

function setup(db: Database) {
  const owner = randomUUID();
  const thread = randomUUID();
  const project = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Test','test',?)").run(project, owner);
  db.query(`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,last_seq)
    VALUES(?,?,?,?,'main','gateway','openai',9007199254740995)`).run(thread, project, thread, owner);

  return { owner, thread };
}

function event(db: Database, thread: string, raw: string, seq: bigint) {
  db.query(`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,raw,occurred_at)
    VALUES(?,?,?,'worker','provider_raw','{}',?,?)`).run(thread, seq, randomUUID(), raw, old);
}

function legacyReplication(db: Database, thread: string, owner: string, data: Buffer) {
  const epoch = randomUUID();
  db.query("INSERT INTO thread_replication_sources(thread_id) VALUES(?)").run(thread);
  db.query("INSERT INTO thread_replication_clock(thread_id,owner_user_id,epoch) VALUES(?,?,?)").run(
    thread,
    owner,
    epoch,
  );
  db.query("INSERT INTO thread_replication_content(thread_id,sha256,data) VALUES(?,?,?)").run(
    thread,
    digest(data),
    data,
  );
  db.query(`INSERT INTO thread_replication_journal(thread_id,epoch,seq,kind,entity_id,payload)
    VALUES(?,?,9007199254740994,'item','large',?)`).run(thread, epoch, data);
}

// Reopen the database between every batch. Transaction-local state cannot advance the scan.
function step(file: string, owner: string) {
  return Effect.runPromise(compactStorage(owner).pipe(Effect.provide(sqliteLayer(file, { existing: true }))));
}

test("v21 resumes storage migration after restart and keeps the original event, journal and range bytes", async () => {
  const file = join(tempDir("canopy-storage-"), "gateway.sqlite");
  const data = Buffer.from("range content".repeat(13000));
  const large = JSON.stringify({ text: "a".repeat(540000) });
  const small = '{"n":9007199254740997, "decimal":1.2300, "text":"' + "large".repeat(600) + '"}';
  using db = new Database(file, { create: true });
  createSqliteSchemaV21(db);
  const { thread, owner } = setup(db);
  legacyReplication(db, thread, owner, data);
  event(db, thread, large, 9007199254740993n);
  event(db, thread, small, 9007199254740994n);
  // All three history tables check thread_id. A STRICT ALTER ADD revalidates
  // every row, including its whole JSON payload, before startup can finish.
  let visits = 0;
  db.function("canopy_uuid", { deterministic: true }, (id: string) => {
    if (id === thread) visits++;

    return canonicalUuid.test(id);
  });
  await upgradeSqliteFile(db);
  expect(visits).toBe(0);
  expect(db.query("PRAGMA integrity_check").values()).toEqual([["ok"]]);
  expect(db.query("SELECT raw IS NOT NULL FROM thread_events").values()).toEqual([[1], [1]]);
  expect(await step(file, randomUUID())).toBe(false);
  expect(await step(file, owner)).toBe(true);
  expect(await step(file, owner)).toBe(true);
  expect(await step(file, owner)).toBe(true);
  expect(db.query("SELECT CAST(event_seq AS TEXT) FROM thread_storage_compaction").values()).toEqual([
    ["9007199254740993"],
  ]);
  expect(await step(file, owner)).toBe(true);
  expect(await step(file, owner)).toBe(false);
  expect(db.query("SELECT raw IS NULL, length(raw_storage)<raw_bytes FROM thread_events").values()).toEqual([
    [1, 1],
    [1, 1],
  ]);
  expect(db.query("SELECT raw FROM thread_event_sources ORDER BY seq").values()).toEqual([[large], [small]]);
  expect(db.query("SELECT payload,payload_bytes FROM thread_event_payloads").values()).toEqual([
    ["{}", null],
    ["{}", null],
  ]);
  expect(
    db.query("SELECT original_bytes,canopy_unpack(data,original_bytes)=? FROM thread_replication_content").values(data),
  ).toEqual([[data.length, 1]]);
  expect(
    db
      .query("SELECT original_bytes,canopy_unpack(payload,original_bytes)=? FROM thread_replication_journal")
      .values(data),
  ).toEqual([[data.length, 1]]);

  // Damage only the last frame. Reading the first chunk must not touch the corrupt suffix.
  const packed = db.query<{ data: Uint8Array }, []>("SELECT data FROM thread_replication_content").get()!.data;
  const last = packed.length - 1;
  packed[last] = packed[last]! ^ 1;
  db.query("UPDATE thread_replication_content SET data=?").run(packed);
  const read = db.query("SELECT canopy_unpack_range(data,original_bytes,?,1024)=? FROM thread_replication_content");
  expect(read.values(0, data.subarray(0, 1024))).toEqual([[1]]);
  expect(() => read.values(data.length - 1024, data.subarray(-1024))).toThrow("Invalid packed bytes frame");
});

test("v45 repacks item payloads without changing JSON bytes, raw references or the replication checkpoint", async () => {
  const file = join(tempDir("canopy-payloads-"), "gateway.sqlite");
  using db = new Database(file, { create: true });
  createSqliteSchemaV45(db);
  const { thread, owner } = setup(db);
  const chunk = "Zażółć 🍃".repeat(36_000);
  const payload = '{ "n":9007199254740997, "number":1.2300, "itemDelta":{"chunk":' + JSON.stringify(chunk) + "} }";
  const refs = JSON.stringify([{ raw: ["text"], payload: ["itemDelta", "chunk"] }]);
  db.query(`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,item_id,payload,raw,raw_payload_refs,occurred_at)
    VALUES(?,9007199254740993,?,'worker','item_delta','reply',?,'{"text":null}',?,?)`).run(
    thread,
    randomUUID(),
    payload,
    refs,
    old,
  );

  const insert = db.query(`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,item_id,payload,occurred_at)
    VALUES(?,?,?,'worker',?,?,?,?)`);

  const small = JSON.stringify({ itemCompleted: { text: "✓".repeat(500) } });
  insert.run(thread, 9007199254740994n, randomUUID(), "item_completed", "reply", small, old);
  insert.run(thread, 9007199254740995n, randomUUID(), "notice", null, small, old);
  db.query(`INSERT INTO thread_storage_compaction(thread_id,event_seq,content_after,journal_epoch,journal_seq)
    VALUES(?,9007199254740995,'hash',?,9007199254740994)`).run(thread, thread);
  await upgradeSqliteFile(db);
  expect(
    db
      .query(`SELECT event_seq,content_after,journal_epoch,CAST(journal_seq AS TEXT)
    FROM thread_storage_compaction`)
      .values(),
  ).toEqual([[0, "hash", thread, "9007199254740994"]]);
  expect(await step(file, owner)).toBe(true);
  expect(await step(file, owner)).toBe(true);
  expect(await step(file, randomUUID())).toBe(false);
  db.exec(`CREATE TRIGGER reject_packing BEFORE UPDATE OF payload_storage ON thread_events
    BEGIN SELECT RAISE(ABORT,'rollback'); END`);
  expect(await step(file, owner)).toBe("deferred");
  expect(db.query("SELECT event_seq FROM thread_storage_compaction").values()).toEqual([[0]]);
  expect(db.query("SELECT payload FROM thread_events ORDER BY seq LIMIT 1").values()).toEqual([[payload]]);
  db.exec("DROP TRIGGER reject_packing; UPDATE thread_storage_compaction SET ready_at=''");
  expect(await step(file, owner)).toBe(true);
  expect(db.query("SELECT CAST(event_seq AS TEXT) FROM thread_storage_compaction").values()).toEqual([
    ["9007199254740993"],
  ]);
  expect(await step(file, owner)).toBe(true);
  expect(await step(file, owner)).toBe(false);
  expect(
    db.query(`SELECT payload_bytes,length(payload_storage)<payload_bytes FROM thread_events ORDER BY seq`).values(),
  ).toEqual([
    [Buffer.byteLength(payload), 1],
    [Buffer.byteLength(small), 1],
    [null, null],
  ]);
  using reopened = new Database(file, { readwrite: true });
  createSqliteSchema(reopened);
  expect(reopened.query("SELECT payload FROM thread_event_payloads ORDER BY seq").values()).toEqual([
    [payload],
    [small],
    [small],
  ]);
  expect(reopened.query("SELECT raw FROM thread_event_sources ORDER BY seq LIMIT 1").values()).toEqual([
    ['{"text": ' + JSON.stringify(chunk) + "}"],
  ]);
  expect(() => db.exec("UPDATE thread_events SET payload_bytes=NULL WHERE kind='item_delta'")).toThrow(
    "invalid stored event payload",
  );
  db.exec(
    "UPDATE thread_events SET payload_storage=zeroblob(length(payload_storage)) WHERE payload_storage IS NOT NULL",
  );
  expect(db.query("SELECT raw FROM thread_event_sources WHERE seq=9007199254740994").values()).toEqual([[null]]);
  expect(() => db.query("SELECT payload FROM thread_event_payloads WHERE kind='item_delta'").values()).toThrow(
    "Invalid packed bytes index",
  );
  expect(() => db.query("SELECT raw FROM thread_event_sources ORDER BY seq LIMIT 1").values()).toThrow(
    "Invalid packed bytes index",
  );
});

test("only exact images belonging to the event thread become references and survive blob collection", async () => {
  const file = join(tempDir("canopy-images-"), "gateway.sqlite");
  using db = new Database(file, { create: true });
  createSqliteSchema(db);
  const { thread, owner } = setup(db);
  const image = () => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(4096)]);

  const attached = image(),
    unrelated = image(),
    missing = image();

  const turn = randomUUID();

  for (const data of [attached, unrelated])
    db.query("INSERT INTO blobs(sha256,size_bytes,mime_type,data,created_at) VALUES(?,?,'image/png',?,?)").run(
      digest(data),
      data.length,
      data,
      old,
    );
  db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,status,input,author_user_id)
    VALUES(?,?,1,'user','queued','{}',?)`).run(turn, thread, owner);
  db.query(`INSERT INTO attachments(id,owner_user_id,sha256,name,mime_type,kind,size_bytes,thread_id,turn_id)
    VALUES(?,?,?,'a.png','image/png','image',?,?,?)`).run(
    randomUUID(),
    owner,
    digest(attached),
    attached.length,
    thread,
    turn,
  );
  const encoded = attached.toString("base64");

  const raw = JSON.stringify({
    prefix: "🍃",
    items: ["data:image/png;base64," + encoded, encoded, unrelated.toString("base64"), missing.toString("base64")],
  });

  event(db, thread, raw, 1n);
  db.exec("UPDATE thread_storage_compaction SET ready_at=''");
  db.exec(
    "CREATE TRIGGER reject_storage BEFORE UPDATE OF raw_storage ON thread_events BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  expect(await step(file, owner)).toBe("deferred");
  expect(db.query("SELECT 1 FROM thread_blobs").values()).toEqual([]);
  expect(db.query("SELECT raw FROM thread_events").values()).toEqual([[raw]]);
  db.exec("DROP TRIGGER reject_storage; UPDATE thread_storage_compaction SET ready_at=''");
  expect(await step(file, owner)).toBe(true);
  expect(db.query("SELECT verified,retained_history,sha256 FROM thread_blobs").values()).toEqual([
    [0, 1, digest(attached)],
  ]);
  expect(
    db
      .query("SELECT json_array_length(raw_images),length(raw_storage)<? FROM thread_events")
      .values(2 * encoded.length + 256),
  ).toEqual([[2, 1]]);
  db.exec("DELETE FROM attachments");
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) => sql.withTransaction(pruneStorage(sql, owner))).pipe(
      Effect.provide(sqliteLayer(file, { existing: true })),
    ),
  );
  expect(db.query("SELECT sha256 FROM blobs").values()).toEqual([[digest(attached)]]);
  expect(db.query("SELECT raw FROM thread_event_sources").values()).toEqual([[raw]]);
  db.exec("UPDATE blobs SET data=zeroblob(size_bytes)");
  expect(() => db.query("SELECT raw FROM thread_event_sources").values()).toThrow("Invalid stored event image");
});
