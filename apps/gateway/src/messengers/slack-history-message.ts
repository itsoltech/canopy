import { safeFileName } from "@canopy/domain";
import { safeHref } from "@canopy/domain/markdown";
import { Option, Schema } from "effect";
import { MAX_SLACK_MESSAGE_FILES, slackSystemSubtypes } from "./slack-events.ts";
import { slackFileId } from "./slack-files.ts";
import type { SlackHistoryMessage } from "./slack-http.ts";

const Items = Schema.Array(Schema.Unknown);
const isItems = Schema.is(Items);
const isText = Schema.is(Schema.String);
const optionalText = Schema.optional(Schema.String);

const DisplayText = Schema.Struct({ type: Schema.Literals(["plain_text", "mrkdwn"]), text: Schema.String });
const decodeDisplayText = Schema.decodeUnknownOption(DisplayText);

const decodeNode = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.String,
    text: Schema.optional(Schema.Union([Schema.String, DisplayText])),
    elements: Schema.optional(Items),
    fields: Schema.optional(Items),
    style: Schema.optional(Schema.Unknown),
    name: optionalText,
    url: optionalText,
    user_id: optionalText,
    channel_id: optionalText,
  }),
);

function blockText(items: typeof Items.Type, depth = 0): string[] {
  // Slack's deepest supported path is rich_text → list → section → inline element.
  if (depth > 3) return [];

  return items.slice(0, 1000).flatMap((item) => {
    const node = Option.getOrUndefined(decodeNode(item));

    if (!node) return [];
    const text = node.text;

    switch (node.type) {
      case "section":
      case "header": {
        const primary = Option.getOrUndefined(decodeDisplayText(text))?.text;

        const fields = (node.fields ?? []).flatMap(
          (field) => Option.getOrUndefined(decodeDisplayText(field))?.text ?? [],
        );

        return [primary, ...fields].filter(Boolean).join("\n") || [];
      }

      case "rich_text":
        return blockText(node.elements ?? [], depth + 1).join("\n") || [];
      case "rich_text_list":
        return (
          blockText(node.elements ?? [], depth + 1)
            .map((line, index) => `${node.style === "ordered" ? `${index + 1}.` : "•"} ${line}`)
            .join("\n") || []
        );
      case "rich_text_section":
      case "rich_text_preformatted":
        return blockText(node.elements ?? [], depth + 1).join("") || [];
      case "rich_text_quote": {
        const quote = blockText(node.elements ?? [], depth + 1).join("");

        return quote ? `> ${quote}` : [];
      }

      case "markdown":
      case "text":
        return isText(text) ? text : [];
      case "link":
        return isText(text) && text ? text : (safeHref(node.url ?? "") ?? "[link]");
      case "emoji":
        return node.name ? `:${node.name}:` : [];
      case "user":
        return node.user_id ? `<@${node.user_id}>` : [];
      case "channel":
        return node.channel_id ? `<#${node.channel_id}>` : [];
      default:
        return [];
    }
  });
}

const FileRef = Schema.Struct({ id: Schema.String, name: Schema.optional(Schema.NullOr(Schema.String)) });
const decodeFile = Schema.decodeUnknownOption(FileRef);

function historyFiles(items: typeof Items.Type) {
  const files = new Map<string, { id: string; name?: string }>();

  for (const item of items) {
    const file = Option.getOrUndefined(decodeFile(item));

    if (!file || !slackFileId(file.id) || files.has(file.id)) continue;
    files.set(file.id, { id: file.id, ...(file.name && { name: safeFileName(file.name) }) });

    if (files.size === MAX_SLACK_MESSAGE_FILES) break;
  }

  return [...files.values()];
}

export function projectSlackHistoryMessage(message: typeof SlackHistoryMessage.Type, allowed: ReadonlySet<string>) {
  const { type, hidden, subtype, user, ts, thread_ts, reply_count } = message;

  if (type !== "message" || hidden || !user || !allowed.has(user) || slackSystemSubtypes.has(subtype ?? "")) return [];
  const files = isItems(message.files) ? historyFiles(message.files) : [];

  const text = message.text?.trim()
    ? message.text
    : blockText(isItems(message.blocks) ? message.blocks : [])
        .join("\n")
        .slice(0, 40_000);

  return [{ user_id: user, ts, text, thread_ts, reply_count, ...(files.length && { files }) }];
}
