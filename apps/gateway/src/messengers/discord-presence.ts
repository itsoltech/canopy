import { Option, Schema } from "effect";

// Guild snapshots can contain older, shorter IDs outside the selected channel.
const id = Schema.String.check(Schema.isPattern(/^\d{1,20}$/));
const label = Schema.optional(Schema.NullOr(Schema.String));

const member = Schema.Struct({
  nick: label,
  user: Schema.optional(
    Schema.Struct({ id, username: label, global_name: label, bot: Schema.optional(Schema.Boolean) }),
  ),
});

const state = Schema.Struct({
  user_id: id,
  channel_id: Schema.NullOr(id),
  member: Schema.optional(member),
});

const guild = Schema.Struct({
  id,
  name: label,
  channels: Schema.Array(Schema.Struct({ id, type: Schema.Number, name: label })),
  voice_states: Schema.Array(state),
  members: Schema.optional(Schema.Array(member)),
});

const locate = Schema.decodeUnknownOption(Schema.Struct({ guild_id: id }));
const regularVoice = Schema.is(Schema.Struct({ type: Schema.Literal(2) }));
const identify = Schema.decodeUnknownOption(Schema.Struct({ id, name: label }));
const decodeGuild = Schema.decodeUnknownOption(guild);
const decodeState = Schema.decodeUnknownOption(state);

const clean = (name?: string | null) =>
  name
    ?.replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, 100) ?? "";

function participant(entry: typeof state.Type, info = entry.member) {
  return {
    id: entry.user_id,
    channel: entry.channel_id,
    name: clean(info?.nick || info?.user?.global_name || info?.user?.username),
    bot: info?.user?.bot ?? false,
  };
}

function snapshot(data: typeof guild.Type) {
  const members = new Map(data.members?.map((m) => [m.user?.id, m]));

  return {
    id: data.id,
    name: clean(data.name),
    channels: new Map(data.channels.filter((c) => c.type === 2).map((c) => [c.id, clean(c.name)])),
    users: new Map(data.voice_states.map((v) => [v.user_id, participant(v, v.member ?? members.get(v.user_id))])),
  };
}

export type DiscordGuild = ReturnType<typeof snapshot>;

interface Listener {
  guild: DiscordGuild;
  channelId: string;
  update(type: string, data: Schema.Json, userId?: string): void;
  end(): void;
}

/** One lease holder, one live gateway connection and at most one call per Discord account. */
export class DiscordPresence {
  readonly #guilds = new Map<string, DiscordGuild>();
  #send: ((op: number, data: Schema.Json) => boolean) | undefined;
  #listener: Listener | undefined;

  constructor(readonly botUserId: string) {}

  connected(send: (op: number, data: Schema.Json) => boolean, resumed: boolean) {
    if (!resumed) this.#guilds.clear();
    this.#send = send;
  }

  disconnect() {
    this.#listener?.end();
    this.#send = undefined;
  }

  room(channelId: string) {
    if (!this.#send || this.#listener) return undefined;

    for (const guild of this.#guilds.values()) if (guild.channels.has(channelId)) return { guild, send: this.#send };

    return undefined;
  }

  listen(listener: Listener, signal: AbortSignal) {
    signal.throwIfAborted();

    if (this.room(listener.channelId)?.guild !== listener.guild) throw new Error("Discord channel unavailable");
    this.#listener = listener;
    signal.addEventListener(
      "abort",
      () => {
        this.#listener = undefined;
      },
      { once: true },
    );
  }

  // Voice state changes bypass durable text ingest, including while a slow download is pending.
  dispatch(type: string, data: Schema.Json) {
    const listener = this.#listener;

    if (type === "GUILD_CREATE" || type === "GUILD_DELETE" || type === "GUILD_UPDATE") {
      const info = Option.getOrUndefined(identify(data));

      if (!info) return;
      const previous = this.#guilds.get(info.id);

      if (type === "GUILD_UPDATE") {
        if (previous && info.name) previous.name = clean(info.name);

        return;
      }

      if (listener?.guild.id === info.id) listener.end();
      this.#guilds.delete(info.id);

      if (type === "GUILD_CREATE") {
        const value = Option.getOrUndefined(decodeGuild(data));

        if (value) this.#guilds.set(info.id, snapshot(value));
      }

      return;
    }

    if (
      !["VOICE_STATE_UPDATE", "VOICE_SERVER_UPDATE", "CHANNEL_CREATE", "CHANNEL_UPDATE", "CHANNEL_DELETE"].includes(
        type,
      )
    )
      return;
    const location = Option.getOrUndefined(locate(data));
    const current = location && this.#guilds.get(location.guild_id);

    if (!current) return;
    const active = listener?.guild === current ? listener : undefined;

    if (type === "VOICE_SERVER_UPDATE") return active?.update(type, data);

    if (type === "VOICE_STATE_UPDATE") {
      const entry = Option.getOrUndefined(decodeState(data));

      if (!entry) {
        this.#guilds.delete(current.id);

        return active?.end();
      }

      const previous = current.users.get(entry.user_id);

      if (entry.channel_id) {
        const updated = previous && !entry.member ? { ...previous, channel: entry.channel_id } : participant(entry);
        current.users.set(entry.user_id, updated);
      } else current.users.delete(entry.user_id);

      if (
        active &&
        (entry.user_id === this.botUserId ||
          entry.channel_id === active.channelId ||
          previous?.channel === active.channelId)
      )
        active.update(type, data, entry.user_id);

      return;
    }

    const channel = Option.getOrUndefined(identify(data));

    if (!channel) return;

    if (type !== "CHANNEL_DELETE" && regularVoice(data)) current.channels.set(channel.id, clean(channel.name));
    else {
      current.channels.delete(channel.id);

      if (active?.channelId === channel.id) active.end();
    }
  }
}
