import type { DiscordGatewayAdapterLibraryMethods } from "@discordjs/voice";
import { Option, Schema } from "effect";

const server = Schema.Struct({
  guild_id: Schema.String,
  token: Schema.NonEmptyString,
  endpoint: Schema.String,
});

const decodeServer = Schema.decodeUnknownOption(server);
const transferring = Schema.is(Schema.Struct({ guild_id: Schema.String, endpoint: Schema.Null }));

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

// The voice library prepends wss:// and appends the protocol version. Only pass
// DNS labels and an optional decimal port, never a URL, path or credentials.
function trustedEndpoint(endpoint: string) {
  const match = /^((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+discord\.(?:media|gg|com))(?::([0-9]{1,5}))?$/i.exec(
    endpoint,
  );

  if (!match?.[1] || match[1].length > 253) return false;
  const port = Number(match[2] ?? 443);

  return port > 0 && port <= 65535;
}

interface Signalling {
  guildId: string;
  channelId: string;
  botUserId: string;
  fail(stage: "endpoint" | "state" | "moved"): void;
  stage(stage: "join" | "server"): void;
  transfer(): void;
}

export function voiceDispatch(options: Signalling, adapter: DiscordGatewayAdapterLibraryMethods) {
  // The library starts networking only on the server update. Either event may arrive first.
  let pending: typeof server.Type | undefined;
  let session: string | undefined;

  return (type: string, data: Schema.Json) => {
    if (type === "VOICE_SERVER_UPDATE") {
      if (transferring(data) && data.guild_id === options.guildId) {
        pending = undefined;
        options.transfer();

        return;
      }

      const update = Option.getOrUndefined(decodeServer(data));

      if (!update || update.guild_id !== options.guildId || !trustedEndpoint(update.endpoint))
        return options.fail("endpoint");

      if (session) adapter.onVoiceServerUpdate(update);
      else {
        pending = update;
        options.stage("join");
      }

      return;
    }

    if (type !== "VOICE_STATE_UPDATE") return;
    const state = Option.getOrUndefined(decodeState(data));

    if (!state) return options.fail("state");

    if (state.guild_id !== options.guildId || state.user_id !== options.botUserId) return;

    if (state.channel_id !== options.channelId || (session && state.session_id !== session))
      return options.fail("moved");

    if (!session && !pending) options.stage("server");
    session = state.session_id;
    adapter.onVoiceStateUpdate({ ...state, request_to_speak_timestamp: state.request_to_speak_timestamp ?? null });

    if (pending) {
      adapter.onVoiceServerUpdate(pending);
      pending = undefined;
    }
  };
}
