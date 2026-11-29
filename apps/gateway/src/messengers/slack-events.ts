import { Match, Option, Schema } from "effect";
import { slackFileId } from "./slack-files.ts";
import type { MessengerEvent } from "./types.ts";

export const MAX_SLACK_MESSAGE_FILES = 100;
export const slackChannelId = /^[CGD][A-Z0-9]{1,79}$/;
export const slackTimestamp = /^\d{1,20}\.\d{1,12}$/;

const SlackFiles = Schema.Array(Schema.Json);
const SlackFileRef = Schema.Struct({ id: Schema.String });

export function boundedSlackFileIds(values: readonly string[]): string[] {
  const ids = new Set<string>();

  for (const value of values) {
    if (slackFileId(value)) ids.add(value);

    if (ids.size === MAX_SLACK_MESSAGE_FILES) break;
  }

  return [...ids];
}

function messageFileIds(value: Schema.Json | undefined): string[] {
  const files = Option.getOrElse(Schema.decodeUnknownOption(SlackFiles)(value), () => []);

  const ids = files.flatMap((file) => {
    const reference = Option.getOrUndefined(Schema.decodeUnknownOption(SlackFileRef)(file));

    return reference ? [reference.id] : [];
  });

  return boundedSlackFileIds(ids);
}

const Message = Schema.Struct({
  type: Schema.optional(Schema.String),
  subtype: Schema.optional(Schema.String),
  user: Schema.optional(Schema.String),
  bot_id: Schema.optional(Schema.String),
  app_id: Schema.optional(Schema.String),
  bot_profile: Schema.optional(Schema.JsonObject),
  text: Schema.optional(Schema.String),
  ts: Schema.optional(Schema.String),
  thread_ts: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Json),
  edited: Schema.optional(Schema.Struct({ ts: Schema.String })),
});

const Event = Schema.Struct({
  ...Message.fields,
  channel: Schema.optional(Schema.String),
  channel_type: Schema.optional(Schema.String),
  event_ts: Schema.optional(Schema.String),
  deleted_ts: Schema.optional(Schema.String),
  message: Schema.optional(Message),
  previous_message: Schema.optional(Message),
});

export const SlackEnvelope = Schema.Struct({
  type: Schema.String,
  envelope_id: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
  connection_info: Schema.optional(Schema.Struct({ app_id: Schema.optional(Schema.String) })),
  payload: Schema.optional(
    Schema.Struct({
      type: Schema.optional(Schema.String),
      event_id: Schema.optional(Schema.String),
      team_id: Schema.optional(Schema.String),
      api_app_id: Schema.optional(Schema.String),
      event: Schema.optional(Event),
    }),
  ),
});

export type SlackEvent = MessengerEvent;

export interface SlackIdentity {
  externalId: string;
  botUserId: string;
  teamId: string;
  appId: string;
}

export const slackSystemSubtypes: ReadonlySet<string> = new Set([
  "message_replied",
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
  "channel_name",
  "channel_archive",
  "channel_unarchive",
  "group_join",
  "group_leave",
  "group_topic",
  "group_purpose",
  "group_name",
  "group_archive",
  "group_unarchive",
]);

export function slackEventLogFields(envelope: typeof SlackEnvelope.Type): string {
  const event = envelope.payload?.event;
  const eventId = envelope.payload?.event_id ?? "";
  const channel = event?.channel ?? "";
  const message = event?.subtype === "message_changed" ? event.message : event;
  const ts = event?.subtype === "message_deleted" ? (event.deleted_ts ?? event.previous_message?.ts) : message?.ts;
  const thread = (event?.subtype === "message_deleted" ? event.previous_message?.thread_ts : message?.thread_ts) ?? "";

  // Callback fields are outside our trust boundary. Only emit bounded identifiers and fixed labels.
  const type = event?.type === "message" || event?.type === "app_mention" ? event.type : "other";

  return [
    `event_type=${type}`,
    /^Ev[A-Z0-9]{1,40}$/.test(eventId) ? `event_id=${eventId}` : "",
    slackChannelId.test(channel) ? `channel=${channel}` : "",
    ts && slackTimestamp.test(ts) ? `message_ts=${ts}` : "",
    slackTimestamp.test(thread) ? `thread_ts=${thread}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function slackEvent(envelope: typeof SlackEnvelope.Type, accountId: string, identity: SlackIdentity) {
  const payload = envelope.payload;
  const event = payload?.event;

  if (envelope.type !== "events_api" || payload?.type !== "event_callback" || !payload.event_id || !event?.channel)
    return { ignored: "invalid_event_callback" } as const;

  if (event.type !== "message" && event.type !== "app_mention") return { ignored: "unsupported_event_type" } as const;

  const kind = Match.value(event.subtype).pipe(
    Match.when("message_changed", () => "edit" as const),
    Match.when("message_deleted", () => "delete" as const),
    Match.orElse(() => "message" as const),
  );

  const message = Match.value(kind).pipe(
    Match.when("edit", () => event.message),
    Match.when("delete", () => event.previous_message),
    Match.orElse(() => event),
  );

  if (!message && kind !== "delete") return { ignored: "missing_message" } as const;
  const authorId = message?.user ?? event.user ?? "";

  const ownMutation = kind !== "message" && authorId === identity.botUserId;

  if (
    !ownMutation &&
    (event.bot_id ||
      event.app_id ||
      message?.bot_id ||
      message?.app_id ||
      message?.bot_profile ||
      authorId === identity.botUserId ||
      message?.subtype === "bot_message")
  )
    return { ignored: "app_or_bot_message" } as const;

  if (slackSystemSubtypes.has(event.subtype ?? "")) return { ignored: "system_message" } as const;

  const messageId = kind === "delete" ? (event.deleted_ts ?? message?.ts) : message?.ts;

  if (!messageId || !/^\d+\.\d+$/.test(messageId)) return { ignored: "invalid_message_ts" } as const;
  const text = message?.text ?? "";
  const fileIds = kind === "delete" || ownMutation ? [] : messageFileIds(message?.files);
  const editedTimestamp = message?.edited?.ts;

  return {
    id: payload.event_id,
    accountId,
    channelId: event.channel,
    threadId: message?.thread_ts === messageId ? "" : (message?.thread_ts ?? ""),
    messageId,
    authorId,
    text,
    ...(ownMutation && { ownMutation }),
    ...(editedTimestamp && { editedTimestamp }),
    ...(fileIds.length && { fileIds }),
    timestamp: event.event_ts ?? event.ts ?? messageId,
    mention: event.type === "app_mention" || text.includes(`<@${identity.botUserId}>`),
    direct: event.channel.startsWith("D") || event.channel_type === "im",
    kind,
  } satisfies MessengerEvent;
}
