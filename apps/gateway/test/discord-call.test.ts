import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { DiscordCall } from "../src/messengers/discord-call.ts";
import { DiscordPresence } from "../src/messengers/discord-presence.ts";
import type { startDiscordMedia } from "../src/messengers/voice-media.ts";

const bot = "100000000000000001";
const owner = "200000000000000002";
const guest = "300000000000000003";
const bystander = "400000000000000004";
const channel = "500000000000000005";
const guild = "600000000000000006";
const started = Date.UTC(2026, 11, 14);

function voiceState(id: string, name: string, destination: string | null = channel) {
  return { guild_id: guild, channel_id: destination, user_id: id, member: { nick: name } };
}

let sequence = 0n;

function control(id: string, grant: boolean, when = started + 100) {
  return {
    id: String((BigInt(when - 1420070400000) << 22n) + ++sequence),
    type: 0,
    author: { id, username: "guest" },
    channel_id: channel,
    content: grant ? "canopy voice on" : "canopy voice off",
  };
}

function connectedAccount(now = () => started) {
  const presence = new DiscordPresence(bot, now);
  presence.connected(() => true, false);
  presence.dispatch("GUILD_CREATE", {
    id: guild,
    name: "Server",
    channels: [{ id: channel, name: "Team room", type: 2 }],
    voice_states: [voiceState(owner, "Alex"), voiceState(guest, "Robin")],
  });

  return presence;
}

async function liveCall(presence = connectedAccount()) {
  const errors: string[] = [];
  const snapshots: string[] = [];
  const discarded: string[] = [];
  const received: number[] = [];
  const controller = new AbortController();
  const connected = Promise.withResolvers<Parameters<typeof startDiscordMedia>[0]>();

  const call = new DiscordCall(
    { presence, revision: presence.revision, name: "Canopy", profile: "native", model: "fixture" },
    create(ui.WatchCodexVoiceRequestSchema, { discordOwnerId: owner, discordChannelId: channel }),
    {
      signal: controller.signal,
      fail(detail) {
        errors.push(detail ?? "failed");
        controller.abort();
      },
      context(data) {
        snapshots.push(data);
      },
      peerConnected() {},
      ready() {},
      log() {},
    },
  );

  const offer = await call.offer(async () => ({
    async voicePeer(_signal, _output, ready) {
      return {
        sdp: "local",
        async answer() {
          ready();
        },
        input(frame) {
          received.push(...frame);
        },
      };
    },
    startDiscordMedia(options) {
      options.onRevoke?.((id) => discarded.push(id));
      options.ready();
      connected.resolve(options);

      return { dispatch() {}, play() {} };
    },
  }));

  call.answer("fixture");
  const media = await connected.promise;

  return { presence, media, offer, received, snapshots, discarded, errors, [Symbol.dispose]: () => controller.abort() };
}

test("only consenting humans enter the live mix, roster and speaker hints across joins, withdrawals and moves", async () => {
  using session = await liveCall();
  const { presence, media, received, snapshots, discarded, errors } = session;
  expect(session.offer?.discordPrompt).not.toContain("Robin");
  expect(media.allowed(owner)).toBe(true);
  expect(media.allowed(guest)).toBe(false);
  presence.dispatch("VOICE_STATE_UPDATE", voiceState(bystander, "Sam"));
  presence.message({ ...control(guest, true), guild_id: guild, channel_id: bystander });
  presence.message({ ...control(guest, true), author: { id: guest, bot: true, username: "app" } });
  presence.message(control(guest, true, started - 60000));
  expect(media.allowed(guest)).toBe(false);
  media.input(Uint8Array.of(1), [owner, guest]);
  expect(received).toEqual([]);

  const grant = { ...control(guest, true), guild_id: guild };
  presence.message(grant);
  expect(media.allowed(guest)).toBe(true);
  media.input(Uint8Array.of(2), [guest]);
  expect(snapshots.at(-1)).toContain("Robin");
  expect(snapshots.at(-1)).toContain('"speakingIds":["guest-1"]');
  expect(snapshots.join(" ")).not.toContain(guest);
  expect(snapshots.join(" ")).not.toContain("Sam");
  presence.message(control(guest, false));
  expect(discarded).toEqual([guest]);
  presence.message(grant);
  expect(media.allowed(guest)).toBe(false);
  expect(snapshots.at(-1)).not.toContain("Robin");
  expect(snapshots.at(-1)).not.toContain("guest-1");
  media.input(Uint8Array.of(3), [guest]);
  media.input(Uint8Array.of(4), [owner]);
  expect(received).toEqual([2, 4]);

  presence.message(control(guest, true));
  expect(media.allowed(guest)).toBe(true);
  presence.dispatch("VOICE_STATE_UPDATE", voiceState(guest, "Robin", null));
  presence.dispatch("VOICE_STATE_UPDATE", voiceState(guest, "Robin"));
  expect(media.allowed(guest)).toBe(false);
  expect(discarded).toEqual([guest, guest]);
  expect(errors).toEqual([]);
  presence.message(control(owner, false));
  expect(errors).toHaveLength(1);
  expect(media.signal.aborted).toBe(true);
});

test("a replayed opt-in cannot survive a same-millisecond rejoin or call restart", async () => {
  const presence = connectedAccount();
  const grant = control(guest, true);

  {
    using first = await liveCall(presence);
    presence.message(control(guest, true, started));
    expect(first.media.allowed(guest)).toBe(false);
    presence.message(grant);
    expect(first.media.allowed(guest)).toBe(true);
    presence.dispatch("VOICE_STATE_UPDATE", voiceState(guest, "Robin", null));
    presence.dispatch("VOICE_STATE_UPDATE", voiceState(guest, "Robin"));
    presence.message(grant);
    expect(first.media.allowed(guest)).toBe(false);
  }

  using second = await liveCall(presence);
  presence.message(grant);
  expect(second.media.allowed(guest)).toBe(false);
  presence.message(control(guest, true));
  expect(second.media.allowed(guest)).toBe(true);
  presence.disconnect();
  expect(second.media.signal.aborted).toBe(true);
  second.media.input(Uint8Array.of(1), [guest]);
  expect(second.received).toEqual([]);
});

test("Discord proof is confined to the initiating client and account and expires even after a valid DM", () => {
  let time = started;
  const presence = connectedAccount(() => time);
  const other = connectedAccount();
  const proof = { ...control(owner, true), content: presence.link.begin("desktop") };
  other.link.begin("desktop");
  other.message(proof);
  expect(other.link.consume("desktop", owner)).toBeUndefined();
  presence.message(proof);
  expect(presence.link.pending("phone")).toBeUndefined();
  expect(presence.link.consume("phone", owner)).toBeUndefined();
  expect(presence.link.pending("desktop")?.candidate?.id).toBe(owner);
  time += 300_000;
  expect(presence.link.consume("desktop", owner)).toBeUndefined();
  const next = presence.link.begin("desktop");
  presence.message(proof);
  expect(presence.link.consume("desktop", owner)).toBeUndefined();
  presence.message({ ...control(owner, true, time), content: next });
  expect(presence.link.consume("desktop", owner)?.id).toBe(owner);
  expect(presence.link.consume("desktop", owner)).toBeUndefined();
});
