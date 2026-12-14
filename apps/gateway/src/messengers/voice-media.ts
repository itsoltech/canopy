import type { DiscordGatewayAdapterLibraryMethods, VoiceConnection } from "@discordjs/voice";
import { Option, Schema } from "effect";
import type { AudioOptions, DiscordAudio } from "./voice-media-audio.ts";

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
  failed(): void;
}

const VoiceServer = Schema.Struct({
  guild_id: Schema.String,
  token: Schema.NonEmptyString,
  endpoint: Schema.String.check(Schema.isPattern(/^[a-z0-9.-]+\.discord\.(?:media|gg|com)(?::443)?$/i)),
});

const decodeServer = Schema.decodeUnknownOption(VoiceServer);

const decodeState = Schema.decodeUnknownOption(
  Schema.Struct({
    guild_id: Schema.String,
    user_id: Schema.String,
    channel_id: Schema.NullOr(Schema.String),
    session_id: Schema.NonEmptyString,
    deaf: Schema.Boolean,
    mute: Schema.Boolean,
    self_deaf: Schema.Boolean,
    self_mute: Schema.Boolean,
    self_video: Schema.Boolean,
    suppress: Schema.Boolean,
    request_to_speak_timestamp: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);

function voiceDispatch(options: MediaOptions, adapter: DiscordGatewayAdapterLibraryMethods, fail: () => void) {
  // The library starts networking only on a server update. Discord can send either event first.
  let pending: typeof VoiceServer.Type | undefined;
  let session: string | undefined;

  return (type: string, data: Schema.Json) => {
    if (type === "VOICE_SERVER_UPDATE") {
      const server = Option.getOrUndefined(decodeServer(data));

      if (!server || server.guild_id !== options.guildId) return fail();

      if (session) adapter.onVoiceServerUpdate(server);
      else pending = server;

      return;
    }

    if (type !== "VOICE_STATE_UPDATE") return;
    const state = Option.getOrUndefined(decodeState(data));

    if (!state) return fail();

    if (state.guild_id !== options.guildId || state.user_id !== options.botUserId) return;

    if (state.channel_id !== options.channelId || (session && state.session_id !== session)) return fail();
    session = state.session_id;
    adapter.onVoiceStateUpdate({ ...state, request_to_speak_timestamp: state.request_to_speak_timestamp ?? null });

    if (pending) {
      adapter.onVoiceServerUpdate(pending);
      pending = undefined;
    }
  };
}

/** A call owns its adapter, connection and codecs. Both directions use 20 ms Opus packets. */
export function startDiscordMedia(options: MediaOptions) {
  const { signal, guildId, channelId } = options;
  let dispatch: ReturnType<typeof voiceDispatch> | undefined;
  let connection: VoiceConnection | undefined;
  let audio: DiscordAudio | undefined;
  let stopped = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;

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

  function fail() {
    if (stopped) return;
    stop();

    if (!signal.aborted) options.failed();
  }

  function sendPayload(payload: VoicePayload) {
    // A transport close can trigger an automatic rejoin. The enclosing call
    // owns the channel authorization and must establish a new session instead.
    if (connection && payload.d.channel_id) return false;

    try {
      return options.send(payload);
    } catch {
      return false;
    }
  }

  async function connect() {
    // Keep native DAVE and the WASM codec off the normal gateway startup path.
    const [{ joinVoiceChannel, VoiceConnectionStatus, NetworkingStatusCode, getGroups }, { createDiscordAudio }] =
      await Promise.all([import("@discordjs/voice"), import("./voice-media-audio.ts")]);

    if (stopped) return;
    const codecs = await createDiscordAudio(options);

    if (stopped) return codecs.close();
    audio = codecs;

    // Never let the library reuse another call's adapter through its process-wide guild registry.
    const group = crypto.randomUUID();

    connection = joinVoiceChannel({
      group,
      guildId,
      channelId,
      selfMute: false,
      selfDeaf: false,
      daveEncryption: true,
      adapterCreator(adapter) {
        dispatch = voiceDispatch(options, adapter, fail);

        return { sendPayload, destroy: () => getGroups().delete(group) };
      },
    });

    if (stopped) return stop();
    const { Ready, Disconnected, Signalling } = VoiceConnectionStatus;

    if (connection.state.status === Disconnected) return fail();
    connection.on("error", fail);
    connection.on("stateChange", (before, after) => {
      if (stopped) return;

      if (after.status === Ready && before.status !== Ready && connection) {
        const { state } = after.networking;

        // Bun supplies AES-GCM. The library's optional XChaCha loader cannot resolve
        // dynamic package names in a standalone gateway.
        if (
          state.code !== NetworkingStatusCode.Ready ||
          state.connectionData.encryptionMode !== "aead_aes256_gcm_rtpsize"
        )
          return queueMicrotask(fail);

        codecs.start(
          connection,
          () => {
            clearTimeout(deadline);
            options.ready();
          },
          fail,
        );
      } else if (before.status === Ready || after.status === Disconnected || after.status === Signalling) {
        // Let the library finish processing a close before destroying its adapter.
        queueMicrotask(fail);
      }
    });
  }

  if (!signal.aborted) {
    signal.addEventListener("abort", stop, { once: true });
    deadline = setTimeout(fail, 20_000);
    void connect().catch(fail);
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
