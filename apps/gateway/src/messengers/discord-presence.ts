import { discordAuthor, DiscordLink, type DiscordIdentity } from "./discord-controls.ts";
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
const decodeChannel = Schema.decodeUnknownOption(Schema.Struct({ id, type: Schema.Number, name: label }));
const chatTypes = new Set([0, 2, 5]);
const identify = Schema.decodeUnknownOption(Schema.Struct({ id, name: label }));
const decodeGuild = Schema.decodeUnknownOption(guild);
const decodeState = Schema.decodeUnknownOption(state);

const clean = (name?: string | null) =>
  name
    ?.replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, 100) ?? "";

function participant(entry: typeof state.Type, entered: number, info = entry.member) {
  return {
    id: entry.user_id,
    channel: entry.channel_id,
    name: clean(info?.nick || info?.user?.global_name || info?.user?.username),
    bot: info?.user?.bot ?? false,
    entered,
    withdrawn: 0,
  };
}

function snapshot(data: typeof guild.Type, entered: number) {
  const members = new Map(data.members?.map((m) => [m.user?.id, m]));

  const people = new Map<string, string>();

  for (const { user } of data.members ?? []) {
    if (user && !user.bot && user.username) people.set(user.id, "@" + clean(user.username));

    if (people.size >= 500) break;
  }

  return {
    people,
    chat: new Map(data.channels.filter((c) => chatTypes.has(c.type)).map((c) => [c.id, clean(c.name)])),
    id: data.id,
    name: clean(data.name),
    channels: new Map(data.channels.filter((c) => c.type === 2).map((c) => [c.id, clean(c.name)])),
    users: new Map(
      data.voice_states.map((v) => [v.user_id, participant(v, entered, v.member ?? members.get(v.user_id))]),
    ),
  };
}

export type DiscordGuild = ReturnType<typeof snapshot>;

interface Listener {
  guild: DiscordGuild;
  channelId: string;
  update(type: string, data: Schema.Json, userId?: string): void;
  consent(id: string, granted: boolean): void;
  end(): void;
}

/** One lease holder, one live gateway connection and at most one call per Discord account. */
export class DiscordPresence {
  readonly link: DiscordLink;
  readonly #lastControl = new Map<string, bigint>();
  #started = 0;
  #revision = 0;
  readonly #guilds = new Map<string, DiscordGuild>();
  #send: ((op: number, data: Schema.Json) => boolean) | undefined;
  #listener: Listener | undefined;

  constructor(
    readonly botUserId: string,
    private readonly now = Date.now,
  ) {
    this.link = new DiscordLink(now);
  }

  connected(send: (op: number, data: Schema.Json) => boolean, resumed: boolean) {
    if (!resumed) this.#guilds.clear();
    this.#send = send;
  }

  get online() {
    return !!this.#send;
  }

  get revision() {
    return this.#revision;
  }

  revoke() {
    this.#revision++;
    this.link.clear();
    this.#listener?.end();
  }

  rooms(ownerId: string, guildId?: string, sent = Infinity) {
    if (!this.#send) return [];

    return [...this.#guilds.values()].flatMap((guild) => {
      if (guildId && guild.id !== guildId) return [];
      const user = guild.users.get(ownerId);
      const channel = user?.channel;

      if (
        !user ||
        user.entered > sent ||
        user.withdrawn >= sent ||
        user.bot ||
        !channel ||
        !guild.channels.has(channel)
      )
        return [];

      return [{ id: channel, name: guild.channels.get(channel) || channel, server: guild.name }];
    });
  }

  directory(owner?: DiscordIdentity) {
    const channels: { id: string; name: string; server: string }[] = [];
    const people = new Map<string, DiscordIdentity>();

    if (owner) people.set(owner.id, owner);

    for (const guild of this.#guilds.values()) {
      for (const [id, name] of guild.chat) {
        if (channels.length >= 2000) break;
        channels.push({ id, name: name || id, server: guild.name });
      }

      for (const user of guild.users.values()) {
        if (!user.bot && user.name && people.size < 1000) people.set(user.id, { id: user.id, name: user.name });
      }

      for (const [id, name] of guild.people) {
        if (people.size >= 1000) break;
        people.set(id, { id, name });
      }
    }

    people.delete(this.botUserId);

    return { channels, users: [...people.values()] };
  }

  // An invitation can still be waiting on Discord's acknowledgement or the owner lookup.
  withdraw(userId: string, channelId?: string, guildId?: string) {
    for (const guild of this.#guilds.values()) {
      if (guildId && guild.id !== guildId) continue;
      const user = guild.users.get(userId);

      if (user && (!channelId || channelId === user.channel)) user.withdrawn = this.now();
    }
  }

  message(data: Schema.Json) {
    const message = discordAuthor(data);

    if (!message || message.person.id === this.botUserId) return;
    const { person, command, guild, channel, sent } = message;
    const current = guild && this.#guilds.get(guild);

    if (current) {
      current.people.delete(person.id);
      current.people.set(person.id, person.name);

      if (current.people.size > 500) {
        const first = current.people.keys().next().value;

        if (first) current.people.delete(first);
      }
    }

    if (!guild) this.link.prove(command, person);
    const listener = this.#listener;

    if (command.toLowerCase() === "canopy voice off") this.withdraw(person.id, guild ? channel : undefined, guild);

    if (!listener || (guild && (current !== listener.guild || channel !== listener.channelId))) return;
    const user = listener.guild.users.get(person.id);

    if (!user || user.bot || user.channel !== listener.channelId) return;
    const action = command.toLowerCase();

    if (action !== "canopy voice on" && action !== "canopy voice off") return;
    // Keep a bounded replay guard across moves and calls, even if Discord's clock runs ahead.
    const previous = this.#lastControl.get(person.id) ?? 0n;

    if (message.sequence > previous) {
      this.#lastControl.delete(person.id);
      this.#lastControl.set(person.id, message.sequence);

      if (this.#lastControl.size > 1000) {
        const oldest = this.#lastControl.keys().next().value;

        if (oldest) this.#lastControl.delete(oldest);
      }
    }

    // A grant in the same millisecond as entry is ambiguous. Always honor withdrawals.
    if (action === "canopy voice off") listener.consent(person.id, false);
    else if (message.sequence > previous && sent > this.#started && sent > user.entered)
      listener.consent(person.id, true);
  }

  disconnect() {
    this.revoke();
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
    this.#started = this.now();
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

        if (value) this.#guilds.set(info.id, snapshot(value, this.now()));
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
        const entered = previous?.channel === entry.channel_id ? previous.entered : this.now();

        const updated =
          previous && !entry.member ? { ...previous, channel: entry.channel_id, entered } : participant(entry, entered);

        if (previous?.channel === entry.channel_id) updated.withdrawn = previous.withdrawn;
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

    const updated = type === "CHANNEL_DELETE" ? undefined : Option.getOrUndefined(decodeChannel(data));

    if (updated && chatTypes.has(updated.type)) current.chat.set(channel.id, clean(channel.name));
    else current.chat.delete(channel.id);

    if (updated?.type === 2) current.channels.set(channel.id, clean(channel.name));
    else {
      current.channels.delete(channel.id);

      if (active?.channelId === channel.id) active.end();
    }
  }
}
