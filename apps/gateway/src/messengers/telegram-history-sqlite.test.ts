import { expect, test } from "bun:test";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import type { BotTurn } from "../bots/types.ts";
import { MessengerStore, type MessengerEvent } from "./store.ts";
import { namedMessengerMessages } from "./display-names.ts";
import { recordDirectPost } from "./store-activity.ts";
import { finishChannelTurn } from "./store-outbound.ts";

async function telegram() {
  const file = join(tempDir("canopy-telegram-store-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });

  const runtime = ManagedRuntime.make(
    MessengerStore.layer(Buffer.alloc(32)).pipe(Layer.provideMerge(sqliteLayer(file))),
  );

  const run = runtime.runPromise;

  try {
    const sql = await run(SqlClient.SqlClient);
    const store = await run(MessengerStore);
    const owner = crypto.randomUUID();
    const bot = crypto.randomUUID();
    const now = new Date();
    await run(sql`INSERT INTO users(id,email,display_name,role) VALUES(${owner},'owner@example.test','Owner','user')`);
    await run(
      sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(${bot},${owner},'bot','{}','codex','native')`,
    );

    const account = await run(
      store.saveAccount(owner, {
        provider: "telegram",
        name: "Team",
        externalId: "10000",
        botToken: "123456:fixture-token-abcdefghijklmnopqrstuvwxyz",
      }),
    );

    const lease = await run(store.claimAccount(owner, account.id, "gateway", now));

    if (!lease) throw new Error("Missing test account lease");

    const route = await run(
      store.saveRoute(owner, {
        botId: bot,
        accountId: account.id,
        channelIds: ["-1001"],
        userIds: ["42", "43"],
        directMessages: true,
        mentions: false,
        observe: false,
        delivery: "reply",
        instructions: "",
      }),
    );

    const [turn] =
      await run(sql<BotTurn>`INSERT INTO bot_turns(id,bot_id,client_request_id,input,status,lease_token,lease_until)
      VALUES(${crypto.randomUUID()},${bot},'private','read','running',${crypto.randomUUID()},${new Date(now.getTime() + 60000)}) RETURNING *`);

    if (!turn) throw new Error("Missing test owner turn");
    await run(sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
      VALUES(${crypto.randomUUID()},${bot},${turn.id},'input','user',${bot},'message','read')`);
    let sequence = 0;

    const ingest = (id: number, overrides: Partial<MessengerEvent> = {}) =>
      run(
        store.ingest(
          owner,
          {
            id: String(++sequence),
            accountId: account.id,
            channelId: "-1001",
            messageId: String(id),
            authorId: "42",
            authorName: "Ana",
            text: "Message " + id,
            timestamp: "1700000000",
            threadId: "",
            mention: true,
            direct: false,
            ...overrides,
          },
          lease,
          now,
        ),
      );

    return {
      run,
      sql,
      store,
      owner,
      bot,
      account,
      lease,
      route,
      turn,
      ingest,
      now,
      [Symbol.asyncDispose]: () => runtime.dispose(),
    };
  } catch (error) {
    await runtime.dispose();
    throw error;
  }
}

test("Telegram history-only groups paginate saved messages, order edits and purge withdrawn authors", async () => {
  await using f = await telegram();
  const { run, sql, owner, turn, route, account, store, ingest, now } = f;

  for (let id = 1; id <= 16; id++) expect(await ingest(id)).toEqual(["route_not_triggered"]);
  expect(await ingest(17, { authorId: "99" })).toEqual(["no_matching_route"]);
  await ingest(16, { kind: "edit", editedTimestamp: "1700000002", text: "Edited" });
  expect(await ingest(16, { kind: "edit", editedTimestamp: "1700000001", text: "Older" })).toEqual([
    "original_message_ignored",
  ]);
  await run(store.dispatch(owner, new Date(now.getTime() + 5000)));
  expect(await run(sql`SELECT id FROM bot_turns WHERE conversation_id IS NOT NULL`)).toEqual([]);
  const read = (before?: string) => run(store.readTelegramHistory(owner, turn, account.id, "-1001", before));
  const page = await read();
  expect(page.messages.map((m) => m.message_id)).toEqual(Array.from({ length: 15 }, (_, i) => String(16 - i)));
  expect(page.messages[0]).toEqual({
    message_id: "16",
    author_id: "42",
    author_name: "Ana",
    text: "Edited",
    timestamp: "1700000000",
  });
  expect(page.next_cursor).toBe("2");
  expect((await read(page.next_cursor)).messages.map((m) => m.message_id)).toEqual(["1"]);
  await expect(run(store.readTelegramHistory(crypto.randomUUID(), turn, account.id, "-1001"))).rejects.toThrow(
    "active conversation",
  );
  await run(store.saveRoute(owner, { ...route, userIds: ["43"] }));
  await run(store.saveRoute(owner, route));
  expect(await read()).toEqual({ messages: [], next_cursor: "" });
});

test("Telegram grants DM posts only after contact and keeps a separate reply queue for each return address", async () => {
  await using f = await telegram();
  const { run, sql, store, owner, bot, turn, route, account, lease, ingest, now } = f;

  const destinations = async () =>
    (await run(store.destinations(owner, turn))).map(({ channel, direct }) => ({ channel, direct }));

  expect(await destinations()).toEqual([{ channel: "-1001", direct: false }]);
  await expect(run(store.postRevision(owner, turn, account.id, "42", "telegram"))).rejects.toThrow(
    "active Telegram subscriptions",
  );
  await run(store.saveRoute(owner, { ...route, mentions: true }));
  expect(await ingest(1, { text: "Group request", channelName: "Team news" })).toEqual(["buffered"]);
  expect(await ingest(2, { direct: true, channelId: "42", text: "Private request" })).toEqual(["buffered"]);
  expect(await destinations()).toEqual([
    { channel: "-1001", direct: false },
    { channel: "42", direct: true },
  ]);
  expect(await run(store.postRevision(owner, turn, account.id, "42", "telegram"))).toBe("1");
  await expect(run(store.readTelegramHistory(owner, turn, account.id, "42"))).rejects.toThrow(
    "active Telegram subscriptions",
  );
  const ready = new Date(now.getTime() + 5000);
  expect((await run(store.dispatchBatch(owner, now))).queued).toBe(false);
  expect((await run(store.dispatchBatch(owner, ready))).queued).toBe(true);

  const queued = await run(
    sql<
      BotTurn & { channel: string }
    >`SELECT t.*,c.channel_id AS channel FROM bot_turns t JOIN bot_channel_conversations c ON c.id=t.conversation_id WHERE t.bot_id=${bot} ORDER BY channel`,
  );

  expect(queued.map((t) => t.channel)).toEqual(["-1001", "42"]);
  const [group, dm] = queued;

  if (!group || !dm) throw new Error("Missing group or DM turn");
  expect(
    await run(sql`SELECT text,messenger_label FROM bot_messages WHERE sender_id='activity' ORDER BY text`),
  ).toEqual([
    { text: "Group request", messenger_label: "Ana (42) · Telegram · Team · channel -1001 · thread 1" },
    { text: "Private request", messenger_label: "Ana (42) · Telegram · Team · DM 42" },
  ]);
  await run(sql.withTransaction(finishChannelTurn(sql, dm, "completed", "Private answer")));
  expect((await run(store.dispatchBatch(crypto.randomUUID(), ready))).outbound.size).toBe(0);
  const replies = await run(store.dispatchBatch(owner, ready));
  expect(replies.queued).toBe(false);
  expect([...replies.outbound]).toEqual([account.id]);
  const [out] = await run(store.outbound(owner, lease, ready));

  if (!out) throw new Error("Missing reply");
  expect([out.channelId, out.threadId, out.text]).toEqual(["42", "", "Private answer"]);
  await run(store.settleOutbound(owner, lease, out.id, { sent: true, messageId: "3", channelId: "42" }, ready));
  expect((await run(store.dispatchBatch(owner, ready))).outbound.size).toBe(0);
  expect(await run(sql`SELECT text,messenger_label FROM bot_messages WHERE message_key='activity:sent'`)).toEqual([
    { text: "Private answer", messenger_label: "Telegram · Team · DM 42" },
  ]);
  const file = crypto.randomUUID();
  const hash = "a".repeat(64);
  await run(sql`INSERT INTO blobs(sha256,size_bytes,data) VALUES(${hash},1,${Buffer.from("x")})`);
  await run(sql`INSERT INTO attachments(id,owner_user_id,sha256,name,mime_type,kind,size_bytes,bot_id,bot_turn_id)
    VALUES(${file},${owner},${hash},'file.txt','text/plain','file',1,${bot},${group.id})`);
  const call = crypto.randomUUID();
  await run(sql`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
    VALUES(${call},${group.id},'post','{"source":"platform","name":"post_telegram_message"}',${JSON.stringify({ account_id: account.id, channel: "-1001", reply_to: "1", message: "Group answer", attachment_ids: [file] })},'completed','{"confirmation":"sent"}')`);
  await run(recordDirectPost(sql, group.id, call));
  await run(sql.withTransaction(finishChannelTurn(sql, group, "completed", "Group answer")));
  expect(
    await run(
      sql`SELECT text,json_extract(attachments,'$[0].id') AS file_id FROM bot_messages WHERE message_key=${"activity:post:" + call}`,
    ),
  ).toEqual([{ text: "Group answer", file_id: file }]);

  const activity = await run(sql<{ id: string; sender_id: string; messenger_label: string }>`
    SELECT id,sender_id,messenger_label FROM bot_messages WHERE sender_id='activity' ORDER BY text`);

  expect((await run(namedMessengerMessages(sql, owner, bot, activity))).map((m) => m.messenger_label)).toEqual([
    "Telegram · Team · Team news · thread 1",
    "Ana (42) · Telegram · Team · Team news · thread 1",
    "Telegram · Team · Direct message to Ana",
    "Ana (42) · Telegram · Team · Direct message",
  ]);
  expect(await run(namedMessengerMessages(sql, crypto.randomUUID(), bot, activity))).toEqual(activity);
  expect(await run(sql`SELECT id FROM messenger_outbound WHERE turn_id=${group.id}`)).toEqual([]);
  await run(store.saveRoute(owner, { ...route, directMessages: false, delivery: "notify" }));
  expect(await destinations()).toEqual([{ channel: "-1001", direct: false }]);
  expect(await run(sql`SELECT status FROM bot_turns WHERE id=${group.id}`)).toEqual([{ status: "interrupted" }]);
});

test("revoked Telegram authors cannot finish or post, and notify routes record a labeled private answer once", async () => {
  await using f = await telegram();
  const { run, sql, store, owner, bot, route, account, ingest, now } = f;
  await run(store.saveRoute(owner, { ...route, mentions: true, delivery: "notify" }));
  expect(await ingest(1, { text: "Group request" })).toEqual(["buffered"]);
  await run(store.dispatch(owner, new Date(now.getTime() + 5000)));

  const [group] =
    await run(sql<BotTurn>`UPDATE bot_turns SET status='running',lease_token=${crypto.randomUUID()},lease_until=${new Date(now.getTime() + 60000)}
    WHERE bot_id=${bot} AND conversation_id IS NOT NULL RETURNING *`);

  if (!group) throw new Error("Missing messenger turn");
  expect(await run(store.postRevision(owner, group, account.id, "-1001", "telegram"))).toBe("1");
  await run(sql.withTransaction(finishChannelTurn(sql, group, "completed", "For owner")));
  await run(sql.withTransaction(finishChannelTurn(sql, group, "completed", "For owner")));
  expect(await run(sql`SELECT text,recipient_id,messenger_label FROM bot_messages WHERE message_key='notify'`)).toEqual(
    [{ text: "For owner", recipient_id: "user", messenger_label: "Canopy · from Telegram · Team · channel -1001" }],
  );
  await run(store.saveRoute(owner, { ...route, mentions: true, userIds: ["43"] }));
  await expect(run(store.postRevision(owner, group, account.id, "-1001", "telegram"))).rejects.toThrow(
    "active conversation",
  );
  await run(sql.withTransaction(finishChannelTurn(sql, group, "completed", "Blocked")));
  expect(await run(sql`SELECT id FROM messenger_outbound WHERE turn_id=${group.id}`)).toEqual([]);
});
