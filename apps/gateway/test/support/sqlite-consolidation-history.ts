import { expect } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { Effect } from "effect";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { compactStorage } from "../../src/maintenance/storage-compaction.ts";
import { openRelocationDatabase } from "../../src/migration/sqlite-relocation.ts";

interface Gateway {
  path: string;
  project: string;
  owner: string;
}

export async function seedPackedEvent(source: Gateway, thread: string) {
  using db = openRelocationDatabase(source.path);
  const image = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(2048)]);
  const hash = Bun.SHA256.hash(image, "hex");
  const raw = JSON.stringify({ text: "historia 🌿".repeat(256), image: image.toString("base64") });
  db.query("INSERT INTO blobs(sha256,size_bytes,data) VALUES(?,?,?)").run(hash, image.length, image);
  db.query("INSERT INTO thread_blobs(thread_id,sha256,retained_history) VALUES(?,?,true)").run(thread, hash);
  db.query(`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,raw,occurred_at)
    VALUES(?,1,?,'worker','provider_raw','{}',?,'2026-01-02T03:04:05.123456Z')`).run(thread, randomUUID(), raw);
  db.query("UPDATE threads SET last_seq=1 WHERE id=?").run(thread);
  db.query("UPDATE thread_storage_compaction SET ready_at='' WHERE thread_id=?").run(thread);
  await Effect.runPromise(compactStorage(source.owner).pipe(Effect.provide(sqliteLayer(source.path))));

  return raw;
}

export function seedHistoricalJoin(source: Gateway, target: Gateway, messengerEnvelope: Uint8Array) {
  using src = openRelocationDatabase(source.path);
  using dest = openRelocationDatabase(target.path);
  const identity = "SELECT node_id FROM computer_identity";
  const from = src.query<{ node_id: string }, []>(identity).get()!.node_id;
  const to = dest.query<{ node_id: string }, []>(identity).get()!.node_id;
  const relay = "d".repeat(64);

  const parent = randomUUID(),
    child = randomUUID(),
    archived = randomUUID(),
    bot = randomUUID();

  const request = randomUUID(),
    at = "2026-01-02T03:04:05.123456Z";

  const thread = `INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,status,
    remote_parent_kind,remote_parent_ref,remote_parent_detached) VALUES(?,?,?,'main',?,'gateway','openai','idle','thread',?,1)`;

  dest.query(thread).run(parent, target.project, target.owner, parent, child + "~" + from.slice(0, 16));
  src.query(thread).run(child, source.project, source.owner, child, parent + "~" + from.slice(0, 16));
  src
    .query(`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,status,
    parent_thread_id,depth) VALUES(?,?,?,'side',?,'gateway','openai','idle',?,1)`)
    .run(archived, source.project, source.owner, child, child);
  src
    .query(`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq)
    VALUES(?,?,1,'completed','user',?,'{}',1,1)`)
    .run(randomUUID(), archived, source.owner);
  src.query("UPDATE threads SET archived_at=? WHERE id IN (?,?)").run(at, archived, child);

  const edge =
    "INSERT INTO computer_redirects(owner_user_id,kind,item_id,from_node_id,home_node_id,basis,moved_at) VALUES(?,'thread',?,?,?,'local_move',?)";

  src.query(edge).run(source.owner, parent, from, relay, at);
  dest.query(edge).run(target.owner, parent, relay, to, at);

  const insertBot =
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,?,?,'codex','native')";

  src
    .query(insertBot)
    .run(
      bot,
      source.owner,
      request,
      JSON.stringify({ projectScope: { allProjects: false, projectIds: [source.project] } }),
    );

  const messenger = randomUUID(),
    route = randomUUID();

  src
    .query(
      "INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials) VALUES(?,?,'News','telegram','group',?)",
    )
    .run(messenger, source.owner, messengerEnvelope);
  src
    .query(`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids)
    VALUES(?,?,?,?,'["-800"]','["42"]')`)
    .run(route, source.owner, bot, messenger);
  src
    .query(`INSERT INTO telegram_channel_history(route_id,channel_id,message_id,author_id,text,provider_timestamp,update_id)
    VALUES(?1,'-800',1,'42','Allowed Telegram report','100',9007199254740993),
    (?1,'-801',2,'42','excluded group','101',2), (?1,'-800',3,'43','excluded author','102',3)`)
    .run(route);

  const updatedAt = src
    .query<{ updated_at: string }, [string]>("SELECT updated_at FROM threads WHERE id=?")
    .get(archived)!.updated_at;

  return { archived, child, parent, bot, from, messenger, route, sourceProject: source.project, at, updatedAt };
}

type History = ReturnType<typeof seedHistoricalJoin>;

export function verifyHistoricalJoin(target: Gateway, h: History) {
  using db = openRelocationDatabase(target.path);
  expect(
    db
      .query(`SELECT h.text,CAST(h.update_id AS TEXT),r.owner_user_id,a.owner_user_id FROM telegram_channel_history h
    JOIN bot_channel_routes r ON r.id=h.route_id JOIN messenger_accounts a ON a.id=r.account_id WHERE r.id=?`)
      .values(h.route),
  ).toEqual([["Allowed Telegram report", "9007199254740993", target.owner, target.owner]]);
  const route = db.query("SELECT remote_parent_ref,remote_parent_detached FROM threads WHERE id=?");
  expect(route.values(h.child)).toEqual([[h.parent, 0]]);
  expect(route.values(h.parent)).toEqual([[h.child, 0]]);
  expect(db.query("SELECT parent_thread_id,archived_at,updated_at FROM threads WHERE id=?").values(h.archived)).toEqual(
    [[h.child, h.at, h.updatedAt]],
  );
  expect(db.query("SELECT configuration->>'$.projectScope.projectIds[0]' FROM bots WHERE id=?").values(h.bot)).toEqual([
    [h.sourceProject + "~" + h.from.slice(0, 16)],
  ]);
  expect(() =>
    db
      .query(
        `INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input) VALUES(?,?,2,'queued','user',?,'{}')`,
      )
      .run(randomUUID(), h.archived, target.owner),
  ).toThrow("thread is archived or deleted");
}
