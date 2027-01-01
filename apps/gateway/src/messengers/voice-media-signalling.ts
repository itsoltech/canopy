import type { DiscordGatewayAdapterLibraryMethods } from "@discordjs/voice";
import { Option, Schema } from "effect";

const hasGuild = Schema.is(Schema.Struct({ guild_id: Schema.String }));
const hasEndpoint = Schema.is(Schema.Struct({ endpoint: Schema.NullOr(Schema.String) }));
const hasToken = Schema.is(Schema.Struct({ token: Schema.NonEmptyString }));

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

export type EndpointFailure = "guild" | "format" | "credential" | "host" | "port" | "route";

// Validate the raw authority before any URL normalization. The library adds wss://
// and ?v=8. Removing Discord's numeric routing segment can send the handshake to the wrong path.
function endpointFailure(endpoint: string): EndpointFailure | undefined {
  const slash = endpoint.indexOf("/");
  const authority = slash < 0 ? endpoint : endpoint.slice(0, slash);
  const colon = authority.indexOf(":");
  const host = colon < 0 ? authority : authority.slice(0, colon);
  const trusted = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+discord\.(?:media|gg|com)$/i;

  if (host.length > 253 || !trusted.test(host)) return "host";

  if (colon >= 0) {
    const port = authority.slice(colon + 1);

    if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return "port";
  }

  if (slash >= 0 && (!/\.discord\.media$/i.test(host) || !/^\/[0-9]{1,20}$/.test(endpoint.slice(slash))))
    return "route";

  return undefined;
}

interface Signalling {
  guildId: string;
  channelId: string;
  botUserId: string;
  fail(stage: "endpoint" | "state" | "moved", reason?: EndpointFailure): void;
  stage(stage: "join" | "server"): void;
  transfer(): void;
}

export function voiceDispatch(options: Signalling, adapter: DiscordGatewayAdapterLibraryMethods) {
  // The library starts networking only on the server update. Either event may arrive first.
  let pending: Parameters<typeof adapter.onVoiceServerUpdate>[0] | undefined;
  let session: string | undefined;

  return (type: string, data: Schema.Json) => {
    if (type === "VOICE_SERVER_UPDATE") {
      if (!hasGuild(data) || data.guild_id !== options.guildId) return options.fail("endpoint", "guild");

      if (!hasEndpoint(data)) return options.fail("endpoint", "format");

      if (data.endpoint === null) {
        pending = undefined;
        options.transfer();

        return;
      }

      if (!hasToken(data)) return options.fail("endpoint", "credential");
      const reason = endpointFailure(data.endpoint);

      if (reason) return options.fail("endpoint", reason);
      const update = { guild_id: data.guild_id, token: data.token, endpoint: data.endpoint };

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
