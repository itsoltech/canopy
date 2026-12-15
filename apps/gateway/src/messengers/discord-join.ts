import { Option, Schema } from "effect";
import { discordAuthor } from "./discord-controls.ts";
import type { DiscordGatewayOptions } from "./discord-gateway.ts";
import { discordRequest } from "./discord-http.ts";
import { isDiscordInvitation } from "./discord-invitation.ts";
import { validDiscordSnowflake } from "./discord-text.ts";

const command = "join-channel";
const freshnessMs = 30_000;
const id = Schema.String.check(Schema.makeFilter(validDiscordSnowflake));

const person = Schema.Struct({
  id,
  bot: Schema.optional(Schema.Literal(false)),
  system: Schema.optional(Schema.Literal(false)),
});

const botOption = Schema.Struct({
  type: Schema.Literal(3),
  name: Schema.Literal("bot"),
  value: Schema.String.check(Schema.isMaxLength(80), Schema.isPattern(/\S/), Schema.isPattern(/^[^\p{Cc}]+$/u)),
});

const decodeInteraction = Schema.decodeUnknownOption(
  Schema.Struct({
    id,
    application_id: id,
    type: Schema.Literal(2),
    token: Schema.String.check(Schema.isPattern(/^[\w+/=-][\w.+/=-]{0,1023}$/)),
    data: Schema.Struct({
      name: Schema.Literal(command),
      type: Schema.Literal(1),
      options: Schema.optional(Schema.Array(botOption).check(Schema.isMaxLength(1))),
    }),
    guild_id: Schema.optional(id),
    member: Schema.optional(Schema.Struct({ user: person })),
    user: Schema.optional(person),
  }),
);

const decodeStandalone = Schema.decodeUnknownOption(
  Schema.Struct({
    content: Schema.String,
    guild_id: Schema.optional(id),
    type: Schema.optional(Schema.Literal(0)),
    attachments: Schema.optional(Schema.Array(Schema.Never)),
    message_reference: Schema.optional(Schema.Never),
    referenced_message: Schema.optional(Schema.Never),
    message_snapshots: Schema.optional(Schema.Never),
    mentions: Schema.optional(Schema.Array(Schema.Struct({ id }))),
  }),
);

const decodeDM = Schema.decodeUnknownOption(Schema.Struct({ id, type: Schema.Literal(1) }));

async function register(options: DiscordGatewayOptions, applicationId: string) {
  // POST upserts just this command, preserving the application's other global commands.
  await discordRequest(
    `applications/${applicationId}/commands`,
    options.credentials.botToken,
    options.signal,
    options.transport,
    {
      method: "POST",
      write: true,
      body: {
        type: 1,
        name: command,
        description: "Invite a Canopy bot to your voice channel and share your voice.",
        options: [{ type: 3, name: "bot", description: "Canopy bot name", required: false, max_length: 80 }],
      },
    },
  );
}

function feedback(content: string) {
  return { content, allowed_mentions: { parse: [] } };
}

async function replyPrivately(
  options: DiscordGatewayOptions,
  user: string,
  direct: string | undefined,
  content: string,
) {
  const { credentials, signal, transport } = options;
  let channel = direct;

  if (!channel) {
    const dm = await discordRequest("users/@me/channels", credentials.botToken, signal, transport, {
      method: "POST",
      write: true,
      body: { recipient_id: user },
    });

    channel = Option.getOrUndefined(decodeDM(dm))?.id;
  }

  if (!channel) return;
  await discordRequest(`channels/${channel}/messages`, credentials.botToken, signal, transport, {
    method: "POST",
    write: true,
    body: feedback(content),
  });
}

const failed = "Canopy couldn’t join your voice channel. Try again.";

/** Voice invitations are live controls. Never replay a request missed while the socket was offline. */
export class DiscordJoins {
  #applicationId: string | undefined;

  constructor(private readonly options: DiscordGatewayOptions) {}

  connected(applicationId: string, resumed: boolean) {
    if (this.options.probe || !this.options.onDiscordJoin || !validDiscordSnowflake(applicationId)) return;
    this.#applicationId = applicationId;

    if (!resumed)
      void register(this.options, applicationId).catch(() =>
        this.options.log?.("stage=discord_join_registration_failed"),
      );
  }

  disconnect() {
    this.#applicationId = undefined;
  }

  // Claim before any async work. Retain every claim through its freshness window across socket resumes.
  #claim(key: string, sent: number) {
    const now = Date.now();

    if (sent < now - freshnessMs || sent > now + 5000) return false;
    const claims = (this.options.state.joinClaims ??= new Map<string, number>());

    for (const [request, expires] of claims) if (expires < now) claims.delete(request);

    if (claims.size >= 1000 || claims.has(key)) return false;
    claims.set(key, sent + freshnessMs);

    return true;
  }

  async #interaction(data: Schema.Json) {
    const { signal, transport, onDiscordJoin, discordPresence } = this.options;
    const interaction = Option.getOrUndefined(decodeInteraction(data));

    if (!interaction || !onDiscordJoin || interaction.application_id !== this.#applicationId) return;
    const { guild_id: guildId, member, user, application_id: app, id: request } = interaction;
    const actor = guildId ? member?.user : user;

    if (!actor || (guildId ? user : member) || actor.id === this.options.botUserId) return;
    const sent = Number(BigInt(request) >> 22n) + 1420070400000;
    const received = Date.now();

    if (!this.#claim(request, sent)) return;
    const token = encodeURIComponent(interaction.token);
    const revision = discordPresence?.revision;

    // Discord must accept the private deferral within three seconds, before the voice call can start.
    await discordRequest(`interactions/${request}/${token}/callback`, undefined, signal, transport, {
      method: "POST",
      write: true,
      body: { type: 5, data: { flags: 64 } },
    });

    let content = failed;
    const botName = interaction.data.options?.[0]?.value.trim();

    if (this.#applicationId === app && !signal.aborted && discordPresence?.revision === revision) {
      const result = await onDiscordJoin({
        userId: actor.id,
        sent: Math.min(sent, received),
        ...(guildId && { guildId }),
        ...(botName && { botName }),
      }).catch(() => failed);

      content = result || "Only the linked Discord user can invite this bot.";
    }

    await discordRequest(`webhooks/${app}/${token}/messages/@original`, undefined, signal, transport, {
      method: "PATCH",
      write: true,
      body: feedback(content),
    });
  }

  async #plain(data: Schema.Json) {
    const { botUserId, onDiscordJoin } = this.options;
    const message = discordAuthor(data);

    if (!message || !this.#applicationId || !onDiscordJoin || message.person.id === botUserId) return;
    const { guild, person, sent } = message;

    if (!this.#claim(String(message.sequence), sent)) return;

    const content = await onDiscordJoin({
      userId: person.id,
      sent: Math.min(sent, Date.now()),
      ...(guild && { guildId: guild }),
    });

    if (content) await replyPrivately(this.options, person.id, guild ? undefined : message.channel, content);
  }

  consume(type: string, data: Schema.Json) {
    const failure = () => this.options.log?.("stage=discord_join_failed");

    if (type === "INTERACTION_CREATE") {
      void this.#interaction(data).catch(failure);

      return true;
    }

    if (type !== "MESSAGE_CREATE" && type !== "MESSAGE_UPDATE") return false;
    const message = Option.getOrUndefined(decodeStandalone(data));

    if (!message) return false;
    const text = message.content.trim();
    const mention = /^<@!?(\d+)>|<@!?(\d+)>$/.exec(text);
    const mentioned = !!mention && (mention[1] ?? mention[2]) === this.options.botUserId;

    // Reply notifications can include the bot in mentions without anyone addressing the bot.
    if (message.guild_id && (!mentioned || !message.mentions?.some((m) => m.id === this.options.botUserId)))
      return false;
    const request = mentioned ? text.replace(mention[0], "").trim() : text;

    if (!isDiscordInvitation(request)) return false;

    if (type === "MESSAGE_CREATE") void this.#plain(data).catch(failure);

    return true;
  }
}
