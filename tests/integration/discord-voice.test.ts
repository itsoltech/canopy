import { Code, ConnectError } from "@connectrpc/connect";
import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { discordBot, discordChannel } from "./support/discord-messenger.ts";
import { discordVoiceFixture, guildId, otherId, ownerId } from "./support/discord-voice.ts";
import { eventually } from "./support/gateway.ts";

test("Discord voice outlives the join request and only the current call can be stopped", async () => {
  const { f, api, accountId, botId, link, access, close, discord, message } = await discordVoiceFixture();
  const join = { accountId, botId, ownerId, channelId: discordChannel, action: "join" };
  const page = new AbortController();

  try {
    await link();
    expect(await api.manageDiscordAccess({ ...join, ownerId: otherId }).catch(ConnectError.from)).toMatchObject({
      code: Code.FailedPrecondition,
    });
    const call = await api.manageDiscordAccess(join, { signal: page.signal });
    page.abort();
    expect(call.callId).not.toBe("");
    expect(call.voiceControlAvailable).toBe(true);
    expect(
      await eventually(async () => f.inputs().some((i) => i.parts.some((p) => p.type === "voice")), Boolean, 7000),
    ).toBe(true);
    expect(await access("status")).toMatchObject({
      callId: call.callId,
      callBotId: botId,
      callChannelId: discordChannel,
    });
    const leave = { accountId, botId, action: "leave", callId: call.callId };
    expect(
      await api.manageDiscordAccess({ ...leave, callId: crypto.randomUUID() }).catch(ConnectError.from),
    ).toMatchObject({ code: Code.FailedPrecondition });
    expect((await api.manageDiscordAccess(join)).callId).toBe(call.callId);
    const delayed = message(ownerId, "Join me on Discord.");
    expect((await api.manageDiscordAccess(leave)).callId).toBe("");
    discord.dispatch("MESSAGE_CREATE", delayed);
    expect(await eventually(async () => discord.sent[0]?.body["content"], Boolean)).toContain("ask me to join again");
    expect((await access("status")).callState).toBe("");
  } finally {
    await close();
  }
}, 25_000);

test("a private owner invitation starts one Discord call without sending the control to the bot model", async () => {
  const { f, api, botId, link, access, close, discord, message } = await discordVoiceFixture();
  const request = { botId, text: "dolacz do mnie na discord", clientRequestId: crypto.randomUUID() };

  try {
    await link();
    const receipt = await api.sendBotMessage(request);

    const call = await eventually(
      () => access("status"),
      (s) => !!s.callId,
    );

    expect(call).toMatchObject({ callBotId: botId, callChannelId: discordChannel });
    expect(
      await eventually(async () => f.inputs().some((i) => i.parts.some((p) => p.type === "voice")), Boolean, 7000),
    ).toBe(true);
    discord.dispatch("MESSAGE_CREATE", message(ownerId, "canopy voice off"));

    const chat = await eventually(
      () => f.read(botId),
      (r) => r.messages.length === 2,
    );

    expect(chat.messages.map((m) => m.text)).toEqual([request.text, expect.stringContaining("stopped sharing")]);
    expect(await api.sendBotMessage(request)).toEqual(receipt);
    expect((await access("status")).callId).toBe("");
    expect(await f.query("SELECT turn_id FROM bot_harness_turns WHERE bot_id=$1", [botId])).toHaveLength(0);
  } finally {
    await close();
  }
}, 25_000);

test("a private Discord invitation follows the linked owner and ends when they leave", async () => {
  const { f, discord, message, botId, link, access, close } = await discordVoiceFixture();
  const text = "Dołącz do mnie na Discordzie!";

  try {
    await link();
    discord.dispatch("MESSAGE_CREATE", message(ownerId, text));

    const call = await eventually(
      () => access("status"),
      (s) => !!s.callId,
    );

    expect(call).toMatchObject({ callBotId: botId, callChannelId: discordChannel });
    expect(
      await eventually(async () => f.inputs().some((i) => i.parts.some((p) => p.type === "voice")), Boolean, 7000),
    ).toBe(true);
    discord.dispatch("VOICE_STATE_UPDATE", { guild_id: guildId, user_id: ownerId, channel_id: null });
    expect(
      await eventually(
        async () => discord.sent.length,
        (n) => n > 0,
      ),
    ).toBe(1);
    expect(discord.sent[0]?.body["content"]).toContain("stay there");
    expect((await access("status")).callId).toBe("");
    expect((await f.read(botId)).messages).toHaveLength(0);
  } finally {
    await close();
  }
}, 25_000);

test("/join-channel checks the caller and guild before selecting a named bot", async () => {
  const { f, discord, message, link, access, close } = await discordVoiceFixture();
  const replies: string[] = [];

  discord.transport.fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;

    if (path.includes("/interactions/")) return new Response(null, { status: 204 });

    if (path.includes("/webhooks/")) {
      replies.push(await request.text());

      return Response.json({});
    }

    return fetch(request);
  };

  function summon(author: string, guild: string, bot?: string) {
    discord.dispatch("INTERACTION_CREATE", {
      type: 2,
      id: message(author, "").id,
      token: "fixture",
      application_id: discordBot,
      guild_id: guild,
      member: { user: { id: author } },
      data: { type: 1, name: "join-channel", options: bot ? [{ type: 3, name: "bot", value: bot }] : [] },
    });
  }

  try {
    await link();
    const other = await f.add(Provider.CODEX);
    const name = other.configuration!.name;
    summon(otherId, guildId, name);
    expect(await eventually(async () => replies[0], Boolean)).toContain("Only the linked Discord user");
    summon(ownerId, otherId, name);
    expect(await eventually(async () => replies[1], Boolean)).toContain("Join a regular voice channel");
    summon(ownerId, guildId);
    expect(await eventually(async () => replies[2], Boolean)).toContain("bot’s name");
    expect((await access("status")).callId).toBe("");
    summon(ownerId, guildId, name);

    expect(
      await eventually(
        () => access("status"),
        (s) => !!s.callId,
      ),
    ).toMatchObject({
      callBotId: other.id,
      callChannelId: discordChannel,
    });
    expect(
      await eventually(
        async () => f.inputs().some((i) => i.parts.some((p) => p.type === "voice" && p.text?.includes(name))),
        Boolean,
        7000,
      ),
    ).toBe(true);
    await access("unlink");
    expect(await eventually(async () => replies[3], Boolean)).toContain("channel changed");
    expect((await access("status")).callId).toBe("");
  } finally {
    await close();
  }
}, 25_000);
