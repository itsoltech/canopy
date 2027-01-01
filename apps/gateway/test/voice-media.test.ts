import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { discordVoiceBundle } from "../../../scripts/build-binaries.ts";
import { openPacket, voicePacket, welcomeBot } from "./support/voice-media-peer.ts";

const guildId = "4567890123456789";
const channelId = "2345678901234567";
const botUserId = "1234567890123456";
const aes = "aead_aes256_gcm_rtpsize";
const xchacha = "aead_xchacha20_poly1305_rtpsize";
const key = Buffer.alloc(32, 12);

const state = {
  user_id: botUserId,
  guild_id: guildId,
  channel_id: channelId,
  session_id: "fixture-session",
  deaf: false,
  mute: false,
  self_deaf: false,
  self_mute: false,
  self_video: false,
  suppress: false,
};

const server = { guild_id: guildId, token: "fixture-token", endpoint: "voice-1.discord.media:50000" };

const directory = tempDir("canopy-voice-");
let bundle: typeof import("./support/voice-media-sockets.ts");

beforeAll(async () => {
  const sockets = join(import.meta.dir, "support/voice-media-sockets.ts");
  const { plugin } = await discordVoiceBundle(`${process.platform}-${process.arch}`);

  // Bun resolves built-in ws and dgram before plugins. Replace only these imports
  // in the actual voice package so even a failed validation cannot open a socket.
  let replaced = false;

  const build = await Bun.build({
    target: "bun",
    entrypoints: [sockets],
    outdir: directory,
    metafile: true,
    minify: { syntax: true, whitespace: true, identifiers: true, keepNames: true },
    plugins: [
      plugin,
      {
        name: "local-voice-sockets",
        setup(builder) {
          builder.onLoad({ filter: /[/\\]@discordjs[/\\]voice[/\\]dist[/\\]index\.mjs$/ }, async ({ path }) => {
            const source = await Bun.file(path).text();

            if (!source.includes('from "ws"') || !source.includes('from "dgram"'))
              throw new Error("Unexpected voice imports");

            replaced = true;

            return {
              loader: "js",
              contents: source.replace(/from "(?:ws|dgram)"/g, `from ${JSON.stringify(sockets)}`),
            };
          });
        },
      },
    ],
  });

  if (!build.success) throw new AggregateError(build.logs);

  if (!replaced) throw new Error("Cannot isolate Discord sockets");
  bundle = await import(join(directory, "voice-media-sockets.js"));
});

async function call(send = true) {
  const controller = new AbortController();
  const joinSent = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const recovered = Promise.withResolvers<void>();
  const errors: string[] = [];
  const log: string[] = [];
  let joins = 0;
  let leaves = 0;
  let live = 0;
  let received = Promise.withResolvers<string[]>();
  let nextFrame: ((speakers: string[]) => void) | undefined;
  let forget: ((id: string) => void) | undefined;
  bundle.sockets.length = 0;
  bundle.datagrams.length = 0;

  const media = bundle.startDiscordMedia({
    signal: controller.signal,
    guildId,
    channelId,
    botUserId,
    send(payload) {
      if (payload.d.channel_id) {
        joins++;
        joinSent.resolve();
      } else if (payload.d.channel_id === null) leaves++;

      return send;
    },
    ready() {
      live++;
      ready.resolve();
    },
    input(_, speakers) {
      if (speakers.length) received.resolve(speakers);
      nextFrame?.(speakers);
      nextFrame = undefined;
    },
    onRevoke(callback) {
      forget = callback;
    },
    allowed: (id) => id === "3456789012345678",
    failed(detail) {
      errors.push(detail);
      joinSent.resolve();
    },
    log(line) {
      log.push(line);

      if (live && line === "stage=audio") recovered.resolve();
    },
  });

  await joinSent.promise;

  return {
    media,
    errors,
    log,
    ready: ready.promise,
    recovered: recovered.promise,
    joins: () => joins,
    leaves: () => leaves,
    live: () => live,
    revokeAndRegrant(id: string) {
      // Regrant before the next mixer tick. The permission check alone cannot drop old packets.
      if (!forget) throw new Error("Missing revocation callback");
      forget(id);

      return new Promise<string[]>((resolve) => {
        nextFrame = resolve;
      });
    },
    async speakers() {
      const speakers = await received.promise;
      received = Promise.withResolvers<string[]>();

      return speakers;
    },
    [Symbol.dispose]: () => controller.abort(),
  };
}

test("Discord media routing survives both server assignment before state and reassignment without a port", async () => {
  using session = await call();
  const first = server.endpoint + "/" + "7".repeat(18);
  const second = server.endpoint.split(":")[0] + "/" + "8".repeat(19);
  session.media.dispatch("VOICE_SERVER_UPDATE", { ...server, endpoint: first });
  expect(bundle.sockets).toHaveLength(0);
  session.media.dispatch("VOICE_STATE_UPDATE", state);
  expect(bundle.sockets[0]?.url === `wss://${first}?v=8`).toBe(true);
  session.media.dispatch("VOICE_SERVER_UPDATE", { guild_id: guildId, endpoint: null });
  expect(bundle.sockets[0]?.closed).toBe(true);
  session.media.dispatch("VOICE_SERVER_UPDATE", { ...server, endpoint: second });
  expect(bundle.sockets[1]?.url === `wss://${second}?v=8`).toBe(true);
  expect(session.joins()).toBe(1);
  expect(session.leaves()).toBe(0);
  expect(session.log.join(" ")).not.toMatch(/fixture|discord\.media|\d{10}/);
  expect(session.errors).toEqual([]);
});

test("untrusted hosts, URL syntax and invalid ports fail before the bot sends credentials", async () => {
  for (const endpoint of [
    "discord.media",
    "v.discord.media.invalid",
    "v..discord.gg",
    "v.discord.com:0",
    "v.discord.media:65536",
    "v.discord.gg:443/path",
    "v.discord.gg:443@invalid",
    "v.discord.gg\n",
    "127.0.0.1:50000",
  ]) {
    using session = await call();
    session.media.dispatch("VOICE_STATE_UPDATE", state);
    session.media.dispatch("VOICE_SERVER_UPDATE", { ...server, endpoint });
    expect(bundle.sockets).toHaveLength(0);
    expect(session.joins()).toBe(1);
    expect(session.leaves()).toBe(1);
    expect(session.errors).toEqual(["Canopy couldn’t verify the Discord voice server. Try joining again."]);
    expect(session.log).toEqual([
      "stage=codecs",
      "stage=join",
      "stage=server",
      expect.stringMatching(/^failed=endpoint reason=(host|port|route)$/),
    ]);
  }
});

test("server validation reports only a fixed reason and never rewrites an unsafe route", async () => {
  const path = "/" + "1".repeat(19);
  const host = server.endpoint.split(":")[0];

  const unsafe = [
    "/path",
    "//123",
    "/123/456",
    "/../123",
    "/%2e%2e/123",
    "/%31",
    "/123\\456",
    path + "?v=1",
    path + "#fragment",
    path + "@other",
    path + "00",
    path + "\n",
  ];

  for (const [reason, data] of [
    ["guild", { ...server, guild_id: "other" }],
    ["credential", { ...server, token: "" }],
    ["credential", { guild_id: guildId, endpoint: server.endpoint }],
    ["format", { ...server, endpoint: 123 }],
    ["format", { guild_id: guildId, token: server.token }],
    ["host", { ...server, endpoint: host + ".invalid" + path }],
    ["host", { ...server, endpoint: "other@" + host + path }],
    ["port", { ...server, endpoint: host + ":65536" + path }],
    ["port", { ...server, endpoint: server.endpoint + "@other" + path }],
    ["route", { ...server, endpoint: server.endpoint.replace(".media", ".com") + path }],
    ...unsafe.map((suffix) => ["route", { ...server, endpoint: server.endpoint + suffix }] as const),
  ] as const) {
    using session = await call();
    session.media.dispatch("VOICE_STATE_UPDATE", state);
    session.media.dispatch("VOICE_SERVER_UPDATE", data);
    expect(bundle.sockets).toHaveLength(0);
    expect(session.log).toEqual(["stage=codecs", "stage=join", "stage=server", "failed=endpoint reason=" + reason]);
    expect(session.errors).toEqual(["Canopy couldn’t verify the Discord voice server. Try joining again."]);
  }
});

test("join, socket, UDP and encryption failures stay distinct and private", async () => {
  using unavailable = await call(false);
  expect(unavailable.errors[0]).toContain("send the join request");

  const expected = {
    websocket: "reach the Discord voice server",
    udp: "UDP",
    cipher: "audio encryption",
    dave: "end-to-end encryption",
  };

  for (const [stage, detail] of Object.entries(expected)) {
    using session = await call();
    session.media.dispatch("VOICE_SERVER_UPDATE", server);
    session.media.dispatch("VOICE_STATE_UPDATE", state);
    const socket = bundle.sockets[0];

    if (!socket) throw new Error("Missing voice socket");

    if (stage === "websocket") socket.onerror?.(new Error("fixture-private-value"));
    else {
      socket.onopen?.();
      socket.packet(2, {
        ssrc: 10,
        ip: stage === "udp" ? "127.0.0.1" : "1.1.1.1",
        port: 50000,
        modes: stage === "cipher" ? ["unsupported"] : [aes],
      });

      if (stage === "dave") {
        bundle.datagrams[0]?.discover();
        await socket.selected.promise;
        socket.packet(4, { mode: aes, secret_key: [...key], dave_protocol_version: 1 });
        socket.binary(25, Buffer.of(0));
      } else expect(bundle.datagrams).toHaveLength(0);
    }

    expect(session.log.at(-1)).toBe(`failed=${stage}`);
    expect(session.errors).toHaveLength(1);
    expect(session.errors[0]).toContain(detail);
    expect([...session.log, ...session.errors].join(" ")).not.toMatch(
      /fixture|permissions|discord\.media|127\.0\.0|\d{10}/,
    );
    expect(session.live()).toBe(0);
  }
});

test("the server cannot change the selected cipher in its session description", async () => {
  using session = await call();
  session.media.dispatch("VOICE_STATE_UPDATE", state);
  session.media.dispatch("VOICE_SERVER_UPDATE", server);
  const socket = bundle.sockets[0];

  if (!socket) throw new Error("Missing voice socket");
  socket.onopen?.();
  socket.packet(2, { ssrc: 10, ip: "1.1.1.1", port: 50000, modes: [xchacha] });
  bundle.datagrams[0]?.discover();
  expect(await socket.selected.promise).toBe(xchacha);
  socket.packet(4, { mode: aes, secret_key: [...key], dave_protocol_version: 1 });
  expect(session.errors[0]).toContain("audio encryption");
  expect(session.log.at(-1)).toBe("failed=cipher");
  expect(socket.closed).toBe(true);
});

test("server transfer cancels stale discovery and keeps the same authorized bot session", async () => {
  using session = await call();
  const transfer = { guild_id: guildId, endpoint: null };
  session.media.dispatch("VOICE_SERVER_UPDATE", server);
  session.media.dispatch("VOICE_SERVER_UPDATE", transfer);
  session.media.dispatch("VOICE_STATE_UPDATE", state);
  expect(bundle.sockets).toHaveLength(0);
  session.media.dispatch("VOICE_SERVER_UPDATE", server);
  const first = bundle.sockets[0];

  if (!first) throw new Error("Missing initial socket");
  first.onopen?.();
  first.packet(2, { ssrc: 10, ip: "1.1.1.1", port: 50000, modes: [xchacha] });
  expect(bundle.datagrams).toHaveLength(1);
  session.media.dispatch("VOICE_SERVER_UPDATE", transfer);
  expect(first.closed).toBe(true);
  session.media.dispatch("VOICE_SERVER_UPDATE", { ...server, endpoint: "voice-2.discord.gg:65535" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(bundle.sockets[1]?.url).toBe("wss://voice-2.discord.gg:65535?v=8");
  expect(session.errors).toEqual([]);
  expect(session.joins()).toBe(1);
  session.media.dispatch("VOICE_STATE_UPDATE", { ...state, session_id: "changed" });
  expect(session.errors[0]).toContain("changed voice sessions");
  expect(bundle.sockets[1]?.closed).toBe(true);
});

test("a live call switches from AES to XChaCha and renews DAVE before sending audio", async () => {
  using session = await call();
  session.media.dispatch("VOICE_STATE_UPDATE", state);

  for (const mode of [aes, xchacha]) {
    const endpoint = mode === aes ? server.endpoint : "voice-2.discord.com";
    session.media.dispatch("VOICE_SERVER_UPDATE", { ...server, endpoint });
    const socket = bundle.sockets.at(-1);

    if (!socket) throw new Error("Missing voice socket");
    expect(socket.url).toBe(`wss://${endpoint}?v=8`);
    socket.onopen?.();
    socket.packet(2, { ssrc: 10, ip: "1.1.1.1", port: 50000, modes: mode === aes ? [xchacha, aes] : [xchacha] });
    const udp = bundle.datagrams.at(-1);

    if (!udp) throw new Error("Missing UDP");
    udp.discover();
    expect(await socket.selected.promise).toBe(mode);
    socket.packet(4, { mode, secret_key: [...key], dave_protocol_version: 1 });
    const { peer, sender, welcome } = welcomeBot(channelId, botUserId, await socket.keyPackage.promise);
    expect(session.live()).toBe(mode === aes ? 0 : 1);
    session.media.play(Buffer.of(9));
    socket.binary(25, sender);
    socket.binary(30, Buffer.concat([Buffer.of(0, 0), welcome]));
    await (mode === aes ? session.ready : session.recovered);
    const frame = Buffer.of(1, 2, 3);
    session.media.play(frame);
    const opus = openPacket(await udp.audio.promise, key, mode === aes);
    expect(peer.decrypt(botUserId, 0, opus).equals(frame)).toBe(true);
    socket.packet(5, { user_id: peer.userId, ssrc: 42, speaking: 1 });
    udp.emit("message", await voicePacket(peer, key, mode === aes));
    expect(await session.speakers()).toEqual([peer.userId]);
    udp.emit("message", await voicePacket(peer, key, mode === aes));
    expect(await session.revokeAndRegrant(peer.userId)).toEqual([]);
    udp.emit("message", await voicePacket(peer, key, mode === aes));
    expect(await session.speakers()).toEqual([peer.userId]);
    expect(session.log.at(-1)).toBe("stage=audio");
    expect(session.errors).toEqual([]);
    expect(session.joins()).toBe(1);
    expect(session.live()).toBe(1);

    if (mode === aes) {
      session.media.play(Buffer.of(7));
      session.media.dispatch("VOICE_SERVER_UPDATE", { guild_id: guildId, endpoint: null });
      expect(socket.closed).toBe(true);
      session.media.play(Buffer.of(8));
    }
  }
});
