import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../packages/db/src/sqlite-schema/index.ts";
import { BotStore } from "../src/bots/store.ts";
import { ComputerStore } from "../src/computers/store.ts";
import { ConfigSync } from "../src/config-sync/engine.ts";
import {
  channelAnalysisEntries,
  finishChannelAnalysis,
  reserveChannelAnalysis,
} from "../src/messengers/channel-context-analysis-store.ts";
import { matchChannelTopics } from "../src/messengers/channel-context-search.ts";
import { activeChannelTurn } from "../src/messengers/conversation-access.ts";
import { MessengerStore } from "../src/messengers/store.ts";
import { gatewayServices } from "../src/runtime.ts";
import { encryptSecret } from "@canopy/db/secrets";

function computer() {
  const owner = crypto.randomUUID();
  const self = "a".repeat(64);
  const key = Buffer.alloc(32);
  const file = join(tempDir("canopy-messenger-privacy-"), "gateway.sqlite");
  const db = new Database(file, { create: true });
  createSqliteSchema(db);
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);
  db.query(
    "INSERT INTO computer_identity(owner_user_id,node_id,name,certificate,private_key) VALUES(?,?,'Local','cert',x'00')",
  ).run(owner, self);
  const runtime = ManagedRuntime.make(gatewayServices(key).pipe(Layer.provideMerge(sqliteLayer(file))));
  const sync = new ConfigSync(new ComputerStore(runtime, owner, key), {}, () => self);

  return {
    owner,
    key,
    db,
    runtime,
    sync,
    async [Symbol.asyncDispose]() {
      try {
        await runtime.dispose();
      } finally {
        db.close();
      }
    },
  };
}

test("saving a linked Slack messenger materializes its shared connector configuration and requires bot authorization", async () => {
  await using env = computer();
  const { owner, key, db, runtime, sync } = env;
  await sync.start();
  const connector = crypto.randomUUID();
  db.query("INSERT INTO connector_oauth_apps(owner_user_id,connector_type,credentials) VALUES(?,'slack',?)").run(
    owner,
    encryptSecret(key, JSON.stringify({ client_id: "client", client_secret: "fixture" })),
  );
  db.query(`INSERT INTO connector_accounts(id,owner_user_id,connector_type,name,namespace,url,transport,auth_kind,status)
      VALUES(?,?,'slack','Team account','team','https://example.test/mcp','http','oauth','connected')`).run(
    connector,
    owner,
  );

  const records = db.query(`SELECT kind,local_id,json_extract(fields,'$.name.value') AS name FROM config_items
    WHERE owner_user_id=? AND kind IN ('connector','oauth_app') ORDER BY kind`);

  expect(records.all(owner)).toEqual([]);
  const store = await runtime.runPromise(MessengerStore);

  const saved = await runtime.runPromise(
    store.saveAccount(owner.toUpperCase(), {
      provider: "slack",
      name: "Team messaging",
      connectorAccountId: connector.toUpperCase(),
      appToken: "xapp-fixture",
    }),
  );

  expect(saved).toMatchObject({ connectorAccountId: connector, enabled: true, status: "needs_authorization" });
  expect(records.all(owner)).toEqual([
    { kind: "connector", local_id: connector, name: "Team account" },
    { kind: "oauth_app", local_id: "slack", name: null },
  ]);
  expect(await runtime.runPromise(store.active(owner, saved.id))).toBe(false);
  await expect(runtime.runPromise(store.credentials(owner, saved.id))).rejects.toThrow(
    "Slack messaging needs authorization",
  );
});

function publishTopic(owner: string, routeId: string, messageId: string, now: Date) {
  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const job = yield* reserveChannelAnalysis(sql, owner, now);

        if (!job) throw new Error("Missing analysis lease");
        expect(job).toMatchObject({ route_id: routeId, channel_id: "CFOO", epoch: "1" });
        const entries = yield* channelAnalysisEntries(sql, job);
        expect(entries).toMatchObject([{ message_id: messageId, own_reply: false, deleted: false }]);
        yield* finishChannelAnalysis(sql, job, entries[0]!.change_no, [
          {
            id: crypto.randomUUID(),
            title: "First topic",
            aliases: ["cobalt"],
            summary: "First author",
            open: true,
            sourceIds: [messageId],
            dependencies: [messageId],
          },
        ]);
      }),
    ),
  );
}

async function slackRoute({ owner, db, runtime }: ReturnType<typeof computer>, observe: boolean) {
  const bot = crypto.randomUUID();
  db.query(
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'bot','{}','codex','native')",
  ).run(bot, owner);
  const store = await runtime.runPromise(MessengerStore);

  const account = await runtime.runPromise(
    store.saveAccount(owner, { name: "Slack", externalId: "team", appToken: "xapp-fixture", botToken: "xoxb-fixture" }),
  );

  const now = new Date();
  const lease = await runtime.runPromise(store.claimAccount(owner, account.id, "gateway", now));

  if (!lease) throw new Error("Missing messenger lease");

  const route = await runtime.runPromise(
    store.saveRoute(owner.toUpperCase(), {
      botId: bot.toUpperCase(),
      accountId: account.id.toUpperCase(),
      channelIds: ["CFOO", "CBAR"],
      userIds: ["UBOB", "UOTHER"],
      directMessages: false,
      observe,
      mentions: true,
      delivery: "reply",
      instructions: "",
    }),
  );

  return { bot, store, account, now, lease, route };
}

test("Slack dispatch captures the SQLite privacy epoch and revokes existing input when the route or account changes", async () => {
  await using env = computer();
  const { owner, db, runtime, sync } = env;
  await sync.start();
  const { bot, store, account, now, lease, route } = await slackRoute(env, false);

  expect(route).toMatchObject({
    botId: bot,
    accountId: account.id,
    channelIds: ["CFOO", "CBAR"],
    userIds: ["UBOB", "UOTHER"],
  });

  const epochs = () =>
    db
      .query(
        "SELECT channel_id,CAST(epoch AS TEXT) AS epoch FROM slack_channel_contexts WHERE route_id=? ORDER BY channel_id",
      )
      .all(route.id);

  expect(epochs()).toEqual([
    { channel_id: "CBAR", epoch: "1" },
    { channel_id: "CFOO", epoch: "1" },
  ]);

  const event = {
    accountId: account.id,
    channelId: "CFOO",
    id: "mention",
    messageId: "123.001",
    timestamp: "123.001",
    threadId: "",
    authorId: "UBOB",
    text: "First author",
    mention: true,
    direct: false,
  };

  expect(await runtime.runPromise(store.ingest(owner, event, lease, now))).toEqual(["buffered"]);
  await runtime.runPromise(publishTopic(owner, route.id, event.messageId, now));

  const topics = () =>
    runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        matchChannelTopics(sql, { route_id: route.id, channel_id: "CFOO" }, "cobalt", "", [], false),
      ),
    );

  expect(await topics()).toMatchObject([
    { title: "First topic", aliases: ["cobalt"], is_open: true, dependencies: [event.messageId] },
  ]);
  await runtime.runPromise(store.dispatch(owner, new Date(now.getTime() + 5000)));

  const turn = db
    .query<{ id: string; epoch: string }, [string]>(
      "SELECT id,CAST(slack_context_epoch AS TEXT) AS epoch FROM bot_turns WHERE bot_id=?",
    )
    .get(bot);

  if (!turn) throw new Error("Missing dispatched turn");
  expect(turn.epoch).toBe("1");
  const active = () => runtime.runPromise(SqlClient.SqlClient.use((sql) => activeChannelTurn(sql, turn.id)));
  expect(await active()).toBe(true);
  expect(
    await runtime.runPromise(
      store.ingest(
        owner,
        {
          ...event,
          id: "retained",
          channelId: "CBAR",
          messageId: "124.001",
          timestamp: "124.001",
          authorId: "UOTHER",
          text: "Retained author",
        },
        lease,
        now,
      ),
    ),
  ).toEqual(["buffered"]);
  await runtime.runPromise(store.saveRoute(owner, { ...route, id: route.id.toUpperCase(), userIds: ["UOTHER"] }));
  expect(await active()).toBe(false);
  expect(await topics()).toEqual([]);
  expect(epochs()).toEqual([
    { channel_id: "CBAR", epoch: "2" },
    { channel_id: "CFOO", epoch: "2" },
  ]);

  const messages = () =>
    db
      .query("SELECT author_id,text,deleted FROM slack_channel_context_messages WHERE route_id=? ORDER BY author_id")
      .all(route.id);

  expect(messages()).toEqual([
    { author_id: "UBOB", text: "", deleted: 1 },
    { author_id: "UOTHER", text: "Retained author", deleted: 0 },
  ]);
  expect(await runtime.runPromise(store.renewAccount(owner, lease, now))).toBe(true);

  const disabled = await runtime.runPromise(
    store.saveAccount(owner, { id: account.id, name: account.name, enabled: false }),
  );

  expect(disabled.enabled).toBe(false);
  expect(epochs()).toEqual([
    { channel_id: "CBAR", epoch: "3" },
    { channel_id: "CFOO", epoch: "3" },
  ]);
  expect(messages()).toEqual([
    { author_id: "UBOB", text: "", deleted: 1 },
    { author_id: "UOTHER", text: "", deleted: 1 },
  ]);
  expect(await runtime.runPromise(store.renewAccount(owner, lease, now))).toBe(false);
  await expect(runtime.runPromise(store.credentials(owner, account.id))).rejects.toThrow(
    "Messenger account unavailable",
  );
});

async function observedSlack(env: ReturnType<typeof computer>) {
  const { owner, runtime } = env;
  const { store, now, lease, account, route } = await slackRoute(env, true);
  const run = runtime.runPromise;
  const bots = await run(BotStore);
  const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);
  const dispatch = (seconds: number) => run(store.dispatchBatch(owner, at(seconds)));

  async function post(
    second: number,
    authorId: string,
    text: string,
    { channelId = "CFOO", messageId = `${1_700_000_000 + second}.000001`, mention = false } = {},
  ) {
    const event = {
      accountId: account.id,
      channelId,
      id: `event-${second}`,
      messageId,
      timestamp: `${1_700_000_000 + second}.000001`,
      threadId: "",
      authorId,
      text,
      mention,
      direct: false,
    };

    expect(await run(store.ingest(owner, event, lease, at(second)))).toEqual(["buffered"]);
  }

  async function receive(channelId: string, threadId: string, lines: string[]) {
    const turn = await run(bots.claim(owner));

    if (!turn) throw new Error("Missing Slack turn");
    expect(await run(bots.conversationContext(turn))).toMatchObject({ channelId, threadId });
    expect(turn.input.split("\n").map((line) => JSON.parse(line).text)).toEqual(lines);
    await run(bots.finish(turn, "completed", ""));
  }

  return { dispatch, post, receive, bots, store, route, run };
}

test("an observed Slack channel keeps interleaved inputs and receipts in order across reply roots and cooldowns", async () => {
  await using env = computer();
  const { post, dispatch, receive } = await observedSlack(env);
  await post(1, "UBOB", "Older root");
  await dispatch(11);
  await receive("CFOO", "1700000001.000001", ["Older root"]);

  await post(17, "UOTHER", "First");
  await post(21, "UBOB", "Second");
  await post(24, "UOTHER", "Third");
  await post(25, "UOTHER", "Fourth");
  // A fresh mention has no cooldown of its own. Only the other channel can pass.
  await post(26, "UOTHER", "New request", { mention: true });
  await post(27, "UBOB", "Independent", { channelId: "CBAR" });

  await dispatch(35);
  await receive("CFOO", "1700000017.000001", ["First"]);
  await dispatch(37);
  await receive("CBAR", "1700000027.000001", ["Independent"]);
  expect((await dispatch(70)).queued).toBe(false);
  await dispatch(71);
  await receive("CFOO", "1700000001.000001", ["Second"]);
  await dispatch(95);
  await receive("CFOO", "1700000017.000001", ["Third", "Fourth"]);
  await dispatch(96);
  await receive("CFOO", "1700000026.000001", ["New request"]);
  expect(
    env.db.query("SELECT text FROM bot_messages WHERE message_key LIKE 'activity:received:%' ORDER BY seq").values(),
  ).toEqual([["Older root"], ["First"], ["Independent"], ["Second"], ["Third"], ["Fourth"], ["New request"]]);
});

test("an observed Slack steer waits for confirmation and cannot overtake another queued reply root", async () => {
  await using env = computer();
  const { owner } = env;
  const { post, dispatch, receive, bots, store, route, run } = await observedSlack(env);
  await run(store.saveRoute(owner, { ...route, channelContext: false }));
  await post(1, "UBOB", "Original");
  await dispatch(11);
  const active = await run(bots.claim(owner));

  if (!active) throw new Error("Missing Slack turn");
  // Slack message timestamps can be closer than floating-point precision, and callbacks can arrive late.
  await post(12, "UOTHER", "Another conversation", { messageId: "1700000012.000000000003" });
  await post(13, "UBOB", "Second update", { messageId: "1700000012.000000000002" });
  await post(14, "UBOB", "First update", { messageId: "1700000012.000000000001" });
  await post(15, "UBOB", "Later");
  const [steer] = (await dispatch(25)).steers;

  if (!steer) throw new Error("Missing Slack update");
  expect(steer.turnId).toBe(active.id);
  expect(steer.text.indexOf("First update")).toBeGreaterThanOrEqual(0);
  expect(steer.text.indexOf("Second update")).toBeGreaterThan(steer.text.indexOf("First update"));
  expect(steer.text).not.toContain("Later");
  expect((await dispatch(26)).queued).toBe(false);
  await run(store.settleSteer(owner, steer.id, true, active.id));
  expect(
    env.db.query("SELECT text FROM bot_messages WHERE message_key LIKE 'activity:received:%' ORDER BY seq").values(),
  ).toEqual([["Original"], ["First update"], ["Second update"]]);
  expect((await dispatch(27)).queued).toBe(true);
  expect((await dispatch(28)).steers).toEqual([]);
  await run(bots.finish(active, "completed", ""));
  await receive("CFOO", "1700000012.000000000003", ["Another conversation"]);
  await dispatch(71);
  await receive("CFOO", "1700000001.000001", ["Later"]);
});
