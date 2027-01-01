import { randomBytes } from "node:crypto";
import { Option, Schema } from "effect";

const id = Schema.String.check(Schema.isPattern(/^\d{17,20}$/));
const decodeText = Schema.decodeUnknownOption(Schema.Struct({ content: Schema.String }));

const decodeMessage = Schema.decodeUnknownOption(
  Schema.Struct({
    id,
    channel_id: id,
    guild_id: Schema.optional(id),
    type: Schema.Literals([0, 19]),
    author: Schema.Struct({
      id,
      username: Schema.NonEmptyString,
      bot: Schema.optional(Schema.Boolean),
      system: Schema.optional(Schema.Boolean),
    }),
    webhook_id: Schema.optional(Schema.String),
    application_id: Schema.optional(Schema.String),
    edited_timestamp: Schema.optional(Schema.Null),
    content: Schema.String,
  }),
);

export interface DiscordIdentity {
  id: string;
  name: string;
}

interface Challenge {
  client: string;
  expires: number;
  command: string;
  candidate?: DiscordIdentity;
}

/** Never send reserved messages to the durable text queue, even edits or failed proofs. */
export function discordControl(type: string, data: Schema.Json) {
  if (type !== "MESSAGE_CREATE" && type !== "MESSAGE_UPDATE") return false;
  const content = Option.getOrUndefined(decodeText(data))?.content.trim();

  return !!content && (/^canopy voice (?:on|off)$/i.test(content) || /\bcanopy link [a-f0-9]{32}\b/i.test(content));
}

export function discordAuthor(data: Schema.Json) {
  const message = Option.getOrUndefined(decodeMessage(data));

  if (!message || message.author.bot || message.author.system || message.webhook_id || message.application_id)
    return undefined;
  const { author } = message;
  const sequence = BigInt(message.id);

  return {
    person: { id: author.id, name: "@" + author.username.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 40) },
    guild: message.guild_id,
    channel: message.channel_id,
    command: message.content.trim(),
    sequence,
    sent: Number(sequence >> 22n) + 1420070400000,
  };
}

/** A proof belongs to one Discord account session and one authenticated Canopy client. */
export class DiscordLink {
  #challenge: Challenge | undefined;

  constructor(private readonly now = Date.now) {}

  begin(client: string) {
    const command = "canopy link " + randomBytes(16).toString("hex");
    this.#challenge = { client, command, expires: this.now() + 300_000 };

    return command;
  }

  clear() {
    this.#challenge = undefined;
  }

  pending(client: string) {
    const challenge = this.#challenge;

    if (challenge && challenge.expires <= this.now()) this.clear();

    return this.#challenge?.client === client ? this.#challenge : undefined;
  }

  prove(command: string, person: DiscordIdentity) {
    const challenge = this.#challenge;

    if (!challenge || challenge.expires <= this.now() || challenge.candidate || challenge.command !== command) return;
    challenge.candidate = person;
    challenge.command = "";
  }

  consume(client: string, expected: string) {
    const person = this.pending(client)?.candidate;

    if (!person || person.id !== expected) return undefined;
    this.clear();

    return person;
  }
}
