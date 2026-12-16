import { afterEach, describe, expect, test } from "bun:test";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import { discordAdapter } from "../../apps/gateway/src/messengers/discord.ts";
import { sendDirectDiscordPost } from "../../apps/gateway/src/messengers/discord-text.ts";
import { DiscordChannels, discordEvent } from "../../apps/gateway/src/messengers/discord-events.ts";
import type { DiscordInvitation } from "../../apps/gateway/src/messengers/discord-invitation.ts";
import type { MessengerRunOptions } from "../../apps/gateway/src/messengers/provider.ts";
import type { MessengerEvent } from "../../apps/gateway/src/messengers/types.ts";
import {
  discordBot,
  discordChannel,
  discordMessengerFixture,
  discordThread,
  discordToken,
} from "./support/discord-messenger.ts";

const credentials = { appToken: "", botToken: discordToken };
const author = "400000000000000001";
const fixtures: ReturnType<typeof discordMessengerFixture>[] = [];
const runs: { controller: AbortController; done: Promise<void> }[] = [];

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 3000;

  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Discord fixture deadline");
    await delay(5);
  }
}

function fixture(options?: Parameters<typeof discordMessengerFixture>[0]) {
  const value = discordMessengerFixture(options);
  fixtures.push(value);

  return value;
}

function run(
  f: ReturnType<typeof fixture>,
  onEvent: (event: MessengerEvent) => Promise<void>,
  options: Pick<MessengerRunOptions, "onDiscordJoin" | "log"> = {},
) {
  const controller = new AbortController();
  const statuses: string[] = [];

  const done = discordAdapter.run(
    {
      accountId: "account",
      credentials,
      botUserId: discordBot,
      transport: f.transport,
      ...options,
      onEvent,
      onStatus: async (status) => {
        statuses.push(status);
      },
    },
    controller.signal,
  );

  runs.push({ controller, done });

  return statuses;
}

const message = (id: string, fields: typeof Schema.JsonObject.Type = {}) => ({
  id,
  channel_id: discordChannel,
  guild_id: "500000000000000001",
  author: { id: author },
  type: 0,
  content: "hello",
  timestamp: "2026-11-27T10:00:00.000Z",
  mentions: [],
  ...fields,
});

/** Direct messages carry no guild. */
function direct(id: string, channel: string) {
  const { guild_id: _guild, ...rest } = message(id, { channel_id: channel });

  return rest;
}

afterEach(async () => {
  for (const { controller, done } of runs.splice(0)) {
    controller.abort();
    await done.catch(() => {});
  }

  for (const f of fixtures.splice(0)) await f.close();
});

describe("Discord messenger adapter", () => {
  test("validation connects once and explains a missing Message Content intent", async () => {
    const signal = AbortSignal.timeout(3000);

    expect(await discordAdapter.validate(credentials, signal, fixture().transport)).toEqual({
      externalId: `discord:${discordBot}`,
      botUserId: discordBot,
    });

    const denied = await discordAdapter
      .validate(credentials, signal, fixture({ closeOnIdentify: 4014 }).transport)
      .then(
        () => undefined,
        (error: Error) => error,
      );

    expect(denied).toMatchObject({ kind: "configuration", code: "message_content_intent" });
  });

  test("threads map to their parent channel and a failed ingest is replayed by resuming", async () => {
    const f = fixture();
    const events: MessengerEvent[] = [];
    let failOnce = true;

    const statuses = run(f, async (event) => {
      if (event.messageId === "600000000000000002" && failOnce) {
        failOnce = false;

        throw new Error("lease lost");
      }

      events.push(event);
    });

    await until(() => statuses.includes("connected"));
    f.dispatch("MESSAGE_CREATE", message("600000000000000001", { mentions: [{ id: discordBot }] }));
    f.dispatch(
      "MESSAGE_CREATE",
      message("600000000000000002", {
        channel_id: discordThread,
        content: "in thread",
        member: { nick: "Ana" },
        author: { id: author, username: "ana42", global_name: "Ana Ruiz" },
      }),
    );
    f.dispatch("MESSAGE_CREATE", message("600000000000000003", { author: { id: discordBot, bot: true } }));
    f.dispatch(
      "MESSAGE_CREATE",
      message("600000000000000004", {
        type: 19,
        message_reference: { message_id: "700000000000000001" },
        referenced_message: { author: { id: discordBot } },
      }),
    );
    f.dispatch("MESSAGE_CREATE", direct("600000000000000005", "800000000000000001"));
    await until(() => events.length === 4);

    // The failing thread message was not acknowledged; the resumed session replayed it in order.
    expect(f.resumes).toEqual([{ session_id: "session-1", seq: 1 }]);
    expect(f.identifies()).toBe(1);
    expect(events.map((event) => event.messageId)).toEqual([
      "600000000000000001",
      "600000000000000002",
      "600000000000000004",
      "600000000000000005",
    ]);
    expect(events[0]).toMatchObject({ channelId: discordChannel, threadId: "", mention: true, direct: false });
    expect(events[1]).toMatchObject({
      channelId: discordChannel,
      channelName: "general",
      authorName: "Ana",
      threadId: `thread:${discordThread}`,
    });
    expect(events[2]).toMatchObject({ mention: true, replyTo: "700000000000000001" });
    expect(events[3]).toMatchObject({ channelId: "800000000000000001", direct: true, mention: false });
  });

  test("heartbeat acknowledgements are not queued behind a slow ingest", async () => {
    const f = fixture({ heartbeatIntervalMs: 40 });
    const release = Promise.withResolvers<void>();
    const events: string[] = [];

    const statuses = run(f, async (event) => {
      await release.promise;
      events.push(event.messageId);
    });

    await until(() => statuses.includes("connected"));
    const seq = f.dispatch("MESSAGE_CREATE", message("600000000000000011"));
    f.dispatch("MESSAGE_CREATE", message("600000000000000012"));
    // Ingest stays blocked for many heartbeat intervals while Discord keeps acknowledging.
    await until(() => f.heartbeats.length >= 8);
    release.resolve();
    await until(() => events.length === 2 && f.heartbeats.at(-1) === seq + 1);

    expect(events).toEqual(["600000000000000011", "600000000000000012"]);
    expect(f.identifies()).toBe(1);
    expect(f.resumes).toEqual([]);
    expect(statuses).not.toContain("retrying");
    // A heartbeat never claims an event before its ingest completed.
    expect(f.heartbeats.slice(0, 8).every((value) => (value ?? 0) < seq)).toBe(true);
  });

  test("replies reference the triggering message, post into threads and split with nonces", async () => {
    const f = fixture();
    const signal = AbortSignal.timeout(3000);
    const base = { id: "outbound-1", accountId: "account", channelId: discordChannel, text: "Done <@123>" };

    expect(
      await discordAdapter.send(credentials, { ...base, threadId: "600000000000000001" }, signal, f.transport),
    ).toEqual({
      channelId: discordChannel,
      messageId: expect.stringMatching(/^\d+$/),
    });
    expect(f.sent[0]).toMatchObject({
      channel: discordChannel,
      body: {
        content: "Done <@123>",
        enforce_nonce: true,
        allowed_mentions: { parse: ["users"] },
        message_reference: { message_id: "600000000000000001" },
      },
    });

    await discordAdapter.send(
      credentials,
      {
        ...base,
        id: "outbound-2",
        threadId: `thread:${discordThread}`,
        text: `${"a".repeat(1800)}\n${"b".repeat(1800)}`,
      },
      signal,
      f.transport,
    );

    expect(f.sent.slice(1).map((sent) => sent.channel)).toEqual([discordThread, discordThread]);
    expect(f.sent[1]!.body["message_reference"]).toBeUndefined();
    expect(new Set(f.sent.map((sent) => sent.body["nonce"])).size).toBe(3);
  });
});

describe("Discord reply files", () => {
  const file = (name: string, bytes: number) => ({ name, mimeType: "application/pdf", data: new Uint8Array(bytes) });

  test("direct replies stay in one message and a receipt missing an attachment is uncertain", async () => {
    const f = fixture();

    const post = {
      id: "approved-call",
      accountId: "account",
      channelId: discordChannel,
      threadId: "600000000000000001",
      text: "Two exhibits",
      files: [file("one.pdf", 16), file("two.pdf", 32)],
    };

    f.respondToNextSend(
      Response.json({
        id: "500000000000000010",
        channel_id: discordChannel,
        attachments: [{ id: "500000000000000011" }],
      }),
    );
    await expect(
      sendDirectDiscordPost(credentials, post, AbortSignal.timeout(2000), f.transport),
    ).rejects.toMatchObject({ kind: "unknown_write", code: "invalid_send_response" });
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.body).toMatchObject({
      files: ["files[0]=one.pdf", "files[1]=two.pdf"],
      content: "Two exhibits",
      message_reference: { message_id: post.threadId, fail_if_not_exists: true },
    });

    const tooLarge = { ...post, files: [file("one.pdf", 6 * 1024 ** 2), file("two.pdf", 5 * 1024 ** 2)] };
    expect(await sendDirectDiscordPost(credentials, tooLarge, AbortSignal.timeout(2000), f.transport)).toMatchObject({
      error: expect.stringContaining("10 MiB"),
    });
    expect(f.sent).toHaveLength(1);
  });

  test("files join the last text part and overflow into further messages within the upload limit", async () => {
    const f = fixture();
    const big = 6 * 1024 ** 2;

    await discordAdapter.send(
      credentials,
      {
        id: "outbound-files",
        accountId: "account",
        channelId: discordChannel,
        threadId: "600000000000000001",
        text: "Here are the reports.",
        files: [file("a.pdf", big), file("b.pdf", big), file("c.pdf", 10)],
      },
      AbortSignal.timeout(3000),
      f.transport,
    );

    // A single message holds at most 10 MB, so the second large file starts a message without text.
    expect(f.sent.map((sent) => sent.body["files"])).toEqual([
      ["files[0]=a.pdf"],
      ["files[0]=b.pdf", "files[1]=c.pdf"],
    ]);
    expect(f.sent[0]!.body).toMatchObject({
      content: "Here are the reports.",
      attachments: [{ id: 0, filename: "a.pdf" }],
      message_reference: { message_id: "600000000000000001" },
    });
    expect(f.sent[1]!.body["content"]).toBeUndefined();
    expect(f.sent[1]!.body["message_reference"]).toBeUndefined();
  });
});

describe("Discord inbound files", () => {
  const cdn =
    "https://cdn.discordapp.com/attachments/200000000000000001/900000000000000001/report%20v2.pdf?ex=1&is=2&hm=3";

  test("attachments become file references, and a message with only files is kept", () => {
    const event = discordEvent(
      "MESSAGE_CREATE",
      message("600000000000000009", {
        content: "",
        attachments: [{ url: cdn }, { url: "https://evil.example/attachments/1/2/x.pdf" }],
      }),
      "account",
      discordBot,
      new DiscordChannels(),
    );

    expect(event).toMatchObject({ text: "", fileIds: [cdn] });
  });

  test("downloads come only from Discord's CDN, without the bot token", async () => {
    const requests: Request[] = [];

    const transport = {
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        requests.push(new Request(input, init));

        return new Response("pdf bytes");
      },
    };

    const signal = AbortSignal.timeout(2000);
    const file = await discordAdapter.download(credentials, cdn, 1024, signal, transport);

    expect(file).toEqual({ name: "report v2.pdf", data: new Uint8Array(Buffer.from("pdf bytes")) });
    expect(requests[0]!.headers.get("authorization")).toBeNull();

    const foreign = await discordAdapter
      .download(credentials, "https://evil.example/attachments/1/2/x.pdf", 1024, signal, transport)
      .then(
        () => undefined,
        (error: Error) => error,
      );

    expect(foreign).toMatchObject({ kind: "configuration", code: "invalid_file_url" });
    expect(requests).toHaveLength(1);
  });
});

const dm = "800000000000000001";
const guild = "500000000000000001";
const interactionToken = "fixture.interaction.token";

function joinFixture() {
  const f = fixture({ heartbeatIntervalMs: 50 });
  const requests: { method: string; path: string; authorized: boolean; body: Schema.Json }[] = [];
  const logs: string[] = [];
  const text: string[] = [];
  const joins: DiscordInvitation[] = [];

  f.transport.fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname.slice("/api/v10/".length);

    if (request.method === "GET" || path.startsWith("channels/")) return fetch(request);
    const body = Schema.decodeUnknownSync(Schema.Json)(await request.json());

    requests.push({ path, method: request.method, authorized: request.headers.has("authorization"), body });

    if (path === "users/@me/channels") return Response.json({ id: dm, type: 1 });

    if (path.startsWith("interactions/")) return new Response(null, { status: path.includes("/refused/") ? 400 : 204 });

    return Response.json({});
  };

  function start(reply: (request: DiscordInvitation) => Promise<string>) {
    return run(
      f,
      async (event) => {
        text.push(event.text);
      },
      {
        onDiscordJoin: async (request) => {
          joins.push(request);

          return reply(request);
        },
        log: (line) => logs.push(line),
      },
    );
  }

  return { f, requests, joins, logs, text, start };
}

function snowflake(sent: number, sequence = 0) {
  return String((BigInt(sent - 1420070400000) << 22n) + BigInt(sequence));
}

function interaction(id: string) {
  return {
    id,
    application_id: discordBot,
    type: 2,
    token: interactionToken,
    user: { id: author },
    data: { name: "join-channel", type: 1 },
  };
}

describe("Discord voice invitations", () => {
  test("only the live account upserts the command and privately defers it while voice connects", async () => {
    const { f, requests, joins, logs, text, start } = joinFixture();
    await discordAdapter.validate(credentials, AbortSignal.timeout(3000), f.transport);
    expect(requests).toEqual([]);

    const result = Promise.withResolvers<string>();
    const statuses = start(() => result.promise);
    await until(() => statuses.includes("connected") && requests.length > 0);
    expect(requests).toMatchObject([
      {
        method: "POST",
        path: `applications/${discordBot}/commands`,
        authorized: true,
        body: {
          name: "join-channel",
          type: 1,
          options: [{ name: "bot", type: 3, required: false }],
        },
      },
    ]);

    const sent = Date.now();
    const id = snowflake(sent);
    const { user, ...command } = interaction(id);

    const guildCommand = {
      ...command,
      guild_id: guild,
      member: { user },
      data: { ...command.data, options: [{ name: "bot", type: 3, value: "Spruce" }] },
    };

    f.dispatch("INTERACTION_CREATE", guildCommand);
    f.dispatch("INTERACTION_CREATE", guildCommand);
    const seq = f.dispatch("MESSAGE_CREATE", message("600000000000000034"));

    try {
      await until(() => joins.length > 0 && f.heartbeats.at(-1) === seq);
      expect(joins).toEqual([{ userId: author, sent, guildId: guild, botName: "Spruce" }]);
      expect(text).toEqual(["hello"]);
      expect(requests.slice(1)).toEqual([
        {
          path: `interactions/${id}/${interactionToken}/callback`,
          method: "POST",
          authorized: false,
          body: { type: 5, data: { flags: 64 } },
        },
      ]);
    } finally {
      result.resolve("Joined.");
    }

    await until(() => requests.length === 3);
    expect(requests[2]).toEqual({
      path: `webhooks/${discordBot}/${interactionToken}/messages/@original`,
      method: "PATCH",
      authorized: false,
      body: { content: "Joined.", allowed_mentions: { parse: [] } },
    });
    expect(logs.join(" ")).not.toContain(interactionToken);
    expect(f.sent).toEqual([]);
  });

  test("rejects foreign, stale, malformed or unacknowledged commands before starting voice", async () => {
    const { f, requests, joins, logs, start } = joinFixture();
    const statuses = start(async () => "");
    await until(() => statuses.includes("connected") && requests.length > 0);

    const sent = Date.now();
    let sequence = 0;
    const fresh = () => interaction(snowflake(sent, ++sequence));

    for (const invalid of [
      { ...fresh(), application_id: author },
      { ...fresh(), type: 3 },
      { ...fresh(), guild_id: guild },
      { ...fresh(), user: { id: author, bot: true } },
      { ...fresh(), data: { name: "other", type: 1 } },
      { ...fresh(), data: { name: "join-channel", type: 1, options: [{ name: "bot", type: 6, value: author }] } },
      interaction(snowflake(sent - 120_000)),
      interaction(snowflake(sent + 120_000)),
    ])
      f.dispatch("INTERACTION_CREATE", invalid);

    const rejected = fresh();
    f.dispatch("INTERACTION_CREATE", { ...rejected, token: "refused" });
    await until(() => logs.includes("stage=discord_join_failed"));
    expect(joins).toEqual([]);
    expect(requests.slice(1).map((r) => r.path)).toEqual([`interactions/${rejected.id}/refused/callback`]);

    f.dispatch("INTERACTION_CREATE", fresh());
    await until(() => requests.length === 4);
    expect(joins).toEqual([{ userId: author, sent }]);
    expect(requests[3]?.body).toMatchObject({ content: expect.stringContaining("linked Discord user") });
    expect(logs.join(" ")).not.toContain(interactionToken);
    expect(f.sent).toEqual([]);
  });

  test("resuming the gateway keeps invitation claims and accepts new commands without another upsert", async () => {
    const { f, requests, joins } = joinFixture();
    let fail = true;

    const statuses = run(
      f,
      async () => {
        if (!fail) return;
        fail = false;

        throw new Error("lease lost");
      },
      {
        onDiscordJoin: async (request) => {
          joins.push(request);

          return "Joined.";
        },
      },
    );

    await until(() => statuses.includes("connected"));
    const sent = Date.now();
    const command = interaction(snowflake(sent));
    f.dispatch("INTERACTION_CREATE", command);
    await until(() => requests.length === 3);
    f.dispatch("MESSAGE_CREATE", message("600000000000000099"));
    await until(() => statuses.filter((s) => s === "connected").length === 2);
    f.dispatch("INTERACTION_CREATE", command);

    const seq = f.dispatch("MESSAGE_CREATE", {
      ...direct(snowflake(sent, 1), dm),
      author: { id: author, username: "Ada" },
      content: "/join-channel",
    });

    await until(() => f.heartbeats.at(-1) === seq && f.sent.length > 0);
    expect(joins).toEqual([
      { userId: author, sent },
      { userId: author, sent },
    ]);
    expect(requests).toHaveLength(3);
  });

  test("replies, forwards and undirected guild messages keep their ordinary text routing", async () => {
    const { f, joins, text, start } = joinFixture();
    const statuses = start(async () => "");
    await until(() => statuses.includes("connected"));
    const sent = Date.now();
    const content = "join me on discord";
    const authorData = { id: author, username: "Ada" };

    const inGuild = message(snowflake(sent), {
      content,
      author: authorData,
      mentions: [{ id: discordBot }],
    });

    f.dispatch("MESSAGE_CREATE", inGuild);
    f.dispatch("MESSAGE_CREATE", {
      ...inGuild,
      id: snowflake(sent, 1),
      type: 19,
      message_reference: { message_id: "700000000000000001" },
      referenced_message: { author: { id: discordBot } },
    });

    const addressed = `<@${discordBot}> ${content}`;
    f.dispatch("MESSAGE_CREATE", { ...inGuild, id: snowflake(sent, 2), type: 19, content: addressed });
    f.dispatch("MESSAGE_CREATE", {
      ...direct(snowflake(sent, 3), dm),
      author: authorData,
      content,
      message_reference: { type: 1, message_id: "700000000000000002" },
      message_snapshots: [{ message: { content } }],
    });
    f.dispatch("MESSAGE_CREATE", {
      ...direct(snowflake(sent, 4), dm),
      author: authorData,
      content,
      attachments: [{ url: "https://cdn.discordapp.com/attachments/200000000000000001/900000000000000001/voice.txt" }],
    });
    f.dispatch("MESSAGE_CREATE", message(snowflake(sent, 5)));
    await until(() => text.at(-1) === "hello");
    expect(text).toEqual([content, content, addressed, content, content, "hello"]);
    expect(joins).toEqual([]);
  });

  test("only new DMs and explicit mentions can invite, with private feedback only for the linked user", async () => {
    const { f, requests, joins, text, start } = joinFixture();
    const statuses = start(async ({ userId }) => (userId === author ? "Joined." : ""));
    await until(() => statuses.includes("connected"));

    const sent = Date.now();
    const user = { id: author, username: "Ada" };

    const invite = {
      ...direct(snowflake(sent), dm),
      author: user,
      content: "dolacz do mnie na discord",
    };

    f.dispatch("MESSAGE_UPDATE", { ...invite, id: snowflake(sent, 1), edited_timestamp: new Date().toISOString() });
    f.dispatch("MESSAGE_CREATE", { ...invite, id: snowflake(sent, 2), webhook_id: author });
    f.dispatch("MESSAGE_CREATE", { ...invite, id: snowflake(sent, 3), author: { ...user, bot: true } });
    f.dispatch("MESSAGE_CREATE", { ...invite, id: snowflake(sent - 120_000) });
    f.dispatch("MESSAGE_CREATE", { ...invite, id: snowflake(sent, 5), author: { ...user, id: guild } });
    f.dispatch("MESSAGE_CREATE", invite);
    f.dispatch("MESSAGE_CREATE", invite);

    f.dispatch(
      "MESSAGE_CREATE",
      message(snowflake(sent, 6), {
        author: user,
        content: `<@!${discordBot}> join me on discord`,
        mentions: [{ id: discordBot }],
      }),
    );

    f.dispatch("MESSAGE_CREATE", { ...invite, id: snowflake(sent, 7), content: "How do I use /join-channel?" });
    await until(() => f.sent.length === 2 && text.length > 0);

    expect(joins).toEqual([
      { userId: guild, sent },
      { userId: author, sent },
      { userId: author, sent, guildId: guild },
    ]);
    expect(text).toEqual(["How do I use /join-channel?"]);
    expect(requests.find((r) => r.path === "users/@me/channels")?.body).toEqual({ recipient_id: author });
    expect(f.sent.map((entry) => entry.channel)).toEqual([dm, dm]);
    expect(f.sent[0]?.body).toEqual({ content: "Joined.", allowed_mentions: { parse: [] } });
  });
});
