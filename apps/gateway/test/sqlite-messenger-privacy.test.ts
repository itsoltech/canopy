import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../packages/db/src/sqlite-schema/index.ts";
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
import { encryptSecret } from "../src/store/secrets.ts";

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

test("Slack dispatch captures the SQLite privacy epoch and revokes existing input when the route or account changes", async () => {
  await using env = computer();
  const { owner, db, runtime, sync } = env;
  await sync.start();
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
      observe: false,
      mentions: true,
      delivery: "reply",
      instructions: "",
    }),
  );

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
