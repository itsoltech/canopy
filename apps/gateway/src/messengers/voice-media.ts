import { getCiphers } from "node:crypto";
import type { VoiceConnection } from "@discordjs/voice";
import { Schema } from "effect";
import { publicIpv4 } from "../network/public-ipv4.ts";
import type { AudioOptions, DiscordAudio } from "./voice-media-audio.ts";
import { voiceDispatch, type EndpointFailure } from "./voice-media-signalling.ts";

interface VoicePayload {
  op: number;
  d: { guild_id: string; channel_id: string | null; self_mute: boolean; self_deaf: boolean };
}

interface MediaOptions extends AudioOptions {
  guildId: string;
  channelId: string;
  signal: AbortSignal;
  send(payload: VoicePayload): boolean;
  ready(): void;
  failed(detail: string): void;
  log?(line: string): void;
}

const messages = {
  codecs: "Canopy couldn’t load Discord voice support. Update the gateway and try again.",
  send: "Canopy couldn’t send the join request. Check the Discord bot connection and try again.",
  join: "Discord didn’t confirm the bot joined. Check View Channel, Connect and Speak permissions and the channel limit.",
  state: "Canopy couldn’t read the bot’s voice status. Try joining again.",
  moved: "The bot left the channel or changed voice sessions. Try joining again.",
  server: "Discord didn’t assign a voice server in time. Try joining again.",
  endpoint: "Canopy couldn’t verify the Discord voice server. Try joining again.",
  websocket: "Canopy couldn’t reach the Discord voice server. Check the gateway’s internet connection.",
  identify: "The Discord voice server didn’t confirm the session. Try joining again.",
  udp: "Canopy couldn’t establish the audio connection. Check that the gateway can send and receive UDP traffic.",
  protocol: "Discord didn’t confirm the audio settings. Try joining again.",
  cipher: "Canopy and Discord couldn’t agree on audio encryption. Update the gateway and try again.",
  dave: "Canopy couldn’t establish end-to-end encryption with Discord. Try joining again.",
  audio: "Canopy lost the encrypted audio connection. Try joining again.",
} as const;

type MediaStage = keyof typeof messages;

const aes = "aead_aes256_gcm_rtpsize";
const xchacha = "aead_xchacha20_poly1305_rtpsize";
const hasAes = getCiphers().includes("aes-256-gcm");

const readyPacket = Schema.is(
  Schema.Struct({
    ip: Schema.String,
    port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
    ssrc: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffffffff })),
    modes: Schema.Array(Schema.String),
  }),
);

const sessionPacket = Schema.is(
  Schema.Struct({
    mode: Schema.String,
    secret_key: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
  }),
);

interface MediaEvents {
  stage(value: MediaStage): void;
  fail(value?: MediaStage): void;
  ready(): void;
  stopped(): boolean;
}

function watchConnection(
  connection: VoiceConnection,
  codecs: DiscordAudio,
  library: typeof import("@discordjs/voice"),
  events: MediaEvents,
  log: MediaOptions["log"],
) {
  const {
    NetworkingStatusCode: Code,
    VoiceConnectionStatus: Status,
    VoiceConnectionDisconnectReason: Reason,
  } = library;

  let started = false;
  let selected: string | undefined;
  const sources = new Set<number>();
  const { ssrcMap } = connection.receiver;
  ssrcMap.on("create", ({ audioSSRC }) => sources.add(audioSSRC));
  ssrcMap.on("delete", ({ audioSSRC }) => sources.delete(audioSSRC));

  // Run before the library creates a UDP socket. Its debug stream includes
  // authentication and session data, so only report our own stage names.
  function validatePacket(packet: { op: number; d: Schema.Json }) {
    if (connection.state.status !== Status.Connecting) return;
    const { code } = connection.state.networking.state;

    const data = packet.d;

    if (packet.op === 4 && code === Code.SelectingProtocol) {
      if (!sessionPacket(data) || data.mode !== selected || data.secret_key.length !== 32) return events.fail("cipher");

      return events.stage("dave");
    }

    if (packet.op !== 2 || code !== Code.Identifying) return;

    if (!readyPacket(data) || !publicIpv4(data.ip)) return events.fail("udp");
    selected = hasAes && data.modes.includes(aes) ? aes : data.modes.includes(xchacha) ? xchacha : undefined;

    if (!selected) events.fail("cipher");
  }

  function onClose({ code }: { code: number }) {
    if (code === 4016) events.fail("cipher");

    if (code === 4017) events.fail("dave");
  }

  connection.on("error", () => events.fail());
  connection.on("stateChange", (before, after) => {
    if (events.stopped()) return;

    // Audio source IDs and buffered packets belong to a single voice server.
    // A replacement may arrive with or without an intermediate null endpoint.
    if (
      (before.status === Status.Ready || before.status === Status.Connecting) &&
      ((after.status === Status.Disconnected && after.reason === Reason.EndpointRemoved) ||
        (after.status === Status.Connecting && before.networking !== after.networking))
    ) {
      codecs.reset();

      for (const id of sources) ssrcMap.delete(id);
    }

    if (after.status === Status.Connecting) {
      const { state } = after.networking;

      switch (state.code) {
        case Code.OpeningWs:
          selected = undefined;
          state.ws.prependListener("packet", validatePacket);
          state.ws.prependOnceListener("close", onClose);
          after.networking.on("stateChange", (_, next) => {
            if (next.code === Code.Closed) state.ws.off("packet", validatePacket).off("close", onClose);
          });

          return events.stage("websocket");
        case Code.Identifying:
          return events.stage("identify");
        case Code.UdpHandshaking:
          return events.stage("udp");
        case Code.SelectingProtocol:
          return events.stage("protocol");
      }
    }

    if (after.status === Status.Ready) {
      const { state } = after.networking;

      if (state.code !== Code.Ready || !selected || state.connectionData.encryptionMode !== selected)
        return events.fail("cipher");
      log?.(selected === aes ? "transport=AES-GCM" : "transport=XChaCha20-Poly1305");

      // DiscordAudio checks DAVE readiness on every packet, including after a server move.
      if (!started) {
        started = true;
        codecs.start(connection, events.ready, () => events.fail());
      }

      return;
    }

    if (after.status === Status.Disconnected && after.reason === Reason.EndpointRemoved) return;
    // Let the library finish processing a close before destroying its adapter.
    queueMicrotask(() => events.fail());
  });
}

/** A call owns its adapter, connection and codecs. Both directions use 20 ms Opus packets. */
export function startDiscordMedia(options: MediaOptions) {
  const { signal, guildId, channelId, botUserId, log } = options;
  let dispatch: ReturnType<typeof voiceDispatch> | undefined;
  let connection: VoiceConnection | undefined;
  let audio: DiscordAudio | undefined;
  let stopped = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let current: MediaStage = "codecs";
  let live = false;

  function stage(value: MediaStage) {
    current = value;
    log?.(`stage=${current}`);

    // Keep a single deadline across the handshake. A live call gets a fresh
    // deadline if Discord starts a new handshake on a different voice server.
    if (value !== "audio" && !deadline) {
      deadline = setTimeout(() => {
        log?.(`timeout=${current}`);
        fail();
      }, 20_000);
    }
  }

  function stop() {
    stopped = true;
    signal.removeEventListener("abort", stop);
    clearTimeout(deadline);
    dispatch = undefined;
    audio?.close();
    audio = undefined;
    connection?.destroy();
    connection = undefined;
  }

  function fail(value: MediaStage = current, reason?: EndpointFailure) {
    if (stopped) return;
    stop();

    if (!signal.aborted) {
      log?.(reason ? `failed=${value} reason=${reason}` : `failed=${value}`);
      options.failed(messages[value]);
    }
  }

  function sendPayload(payload: VoicePayload) {
    // Only the enclosing call can authorize a new session.
    if (connection && payload.d.channel_id) return false;

    try {
      return options.send(payload);
    } catch {
      return false;
    }
  }

  function ready() {
    clearTimeout(deadline);
    deadline = undefined;
    stage("audio");

    if (live) return;
    live = true;
    options.ready();
  }

  async function connect() {
    // Keep native DAVE and the WASM codec off the normal gateway startup path.
    const [library, { createDiscordAudio }] = await Promise.all([
      import("@discordjs/voice"),
      import("./voice-media-audio.ts"),
    ]);

    if (stopped) return;
    const codecs = await createDiscordAudio(options);

    if (stopped) return codecs.close();
    audio = codecs;

    const {
      joinVoiceChannel,
      VoiceConnectionStatus: Status,
      VoiceConnectionDisconnectReason: Reason,
      getGroups,
    } = library;

    function transfer() {
      stage("server");
      // Drop the old sockets immediately. The next server update can reuse only this bot session.
      const state = connection?.state;

      if (connection && (state?.status === Status.Connecting || state?.status === Status.Ready))
        connection.state = { status: Status.Disconnected, adapter: state.adapter, reason: Reason.EndpointRemoved };
    }

    const group = crypto.randomUUID();
    stage("join");
    connection = joinVoiceChannel({
      group,
      guildId,
      channelId,
      selfMute: false,
      selfDeaf: false,
      daveEncryption: true,
      adapterCreator(adapter) {
        dispatch = voiceDispatch({ guildId, channelId, botUserId, transfer, stage, fail }, adapter);

        return { sendPayload, destroy: () => getGroups().delete(group) };
      },
    });

    if (stopped) return stop();

    if (connection.state.status === Status.Disconnected) return fail("send");
    watchConnection(connection, codecs, library, { ready, fail, stage, stopped: () => stopped }, log);
  }

  if (!signal.aborted) {
    signal.addEventListener("abort", stop, { once: true });
    stage("codecs");
    void connect().catch(() => fail());
  }

  return {
    dispatch(type: string, data: Schema.Json) {
      try {
        dispatch?.(type, data);
      } catch {
        fail();
      }
    },
    play(opus: Uint8Array) {
      audio?.play(opus);
    },
  };
}
