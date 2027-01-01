import type { JsonObject, JsonValue } from "@canopy/domain";
import { Option, Schema } from "effect";
import { Invalid } from "../store/errors.ts";
import { MAX_DIRECT_SLACK_POST_LENGTH } from "./direct-slack-post.ts";
import { MAX_DISCORD_TEXT_LENGTH } from "./discord-text.ts";
import { MAX_TELEGRAM_TEXT_LENGTH } from "./telegram-text.ts";
import { messengerLabel, type MessengerProvider } from "./provider.ts";

const states = ["pending", "in_progress", "completed", "blocked"] as const;
const icons = { pending: "☐", in_progress: "⏳", completed: "✅", blocked: "⛔" };
const maxTasks = 20;
const title = Schema.String.check(Schema.isPattern(/^[^\r\n]+$/), Schema.isPattern(/\S/), Schema.isMaxLength(200));
const taskTitles = Schema.NonEmptyArray(title).check(Schema.isMaxLength(maxTasks));
const state = Schema.Literals(states);
const storedTasks = Schema.Array(Schema.Struct({ title, status: state }));
const decodeTitles = Schema.decodeUnknownOption(taskTitles);
export const readPostTasks = Schema.decodeUnknownSync(Schema.fromJsonString(storedTasks));

export interface PostContent {
  body: string;
  tasks: typeof storedTasks.Type;
}

export const progressHint =
  " For progress, post once with a short message as the heading and tasks in order. Update that post as work advances. Always send the final answer separately.";

export const taskParameters = {
  type: "array",
  items: { type: "string", maxLength: 200 },
  minItems: 1,
  maxItems: maxTasks,
  description: "Progress checklist. Use short single-line labels. No files.",
};

export const editHint =
  "Edit your confirmed text post using its message_id and latest version (starts at 1). For progress, pass only changed items in updates (1-based). Keep the checklist and send the final answer separately. For a regular post, supply one unique literal find and its replacement. Check the conversation if delivery is uncertain.";

export const editProperties = {
  channel: { type: "string" },
  message_id: { type: "string" },
  expected_version: { type: "integer", minimum: 1 },
  updates: {
    type: "array",
    minItems: 1,
    maxItems: maxTasks,
    items: {
      type: "object",
      properties: { item: { type: "integer", minimum: 1 }, status: { type: "string", enum: [...states] } },
      required: ["item", "status"],
      additionalProperties: false,
    },
  },
  find: { type: "string", minLength: 1 },
  replace: { type: "string" },
};

export const editRequired = ["channel", "message_id", "expected_version"];

const Edit = Schema.Struct({
  channel: Schema.NonEmptyString,
  message_id: Schema.NonEmptyString,
  expected_version: Schema.Int.check(Schema.isGreaterThan(0)),
  updates: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.Struct({ item: Schema.Int.check(Schema.isGreaterThan(0)), status: state })).check(
      Schema.isMaxLength(maxTasks),
    ),
  ),
  find: Schema.optionalKey(Schema.NonEmptyString),
  replace: Schema.optionalKey(Schema.String),
});

export type PostEdit = typeof Edit.Type;

const decodeEdit = Schema.decodeUnknownOption(Edit, { onExcessProperty: "error" });

export function postEdit(args: JsonObject): PostEdit {
  const change = Option.getOrUndefined(decodeEdit(args));

  if (
    !change ||
    (change.updates
      ? change.find !== undefined || change.replace !== undefined
      : !change.find || change.replace === undefined)
  )
    throw new Invalid("Send task updates or a single find and replace pair.");

  return change;
}

export function postContent(body: string, tasks: JsonValue | undefined): PostContent {
  if (tasks === undefined) return { body, tasks: [] };
  const labels = Option.getOrUndefined(decodeTitles(tasks));

  if (!labels || !Schema.is(title)(body))
    throw new Invalid("Use a short heading and 1 to 20 tasks. Keep each line within 200 characters.");

  return { body, tasks: labels.map((label) => ({ title: label, status: "pending" })) };
}

export function renderPost({ body, tasks }: PostContent) {
  if (!tasks.length) return body;
  const done = tasks.filter((task) => task.status === "completed").length;

  return [`${body} · ${done}/${tasks.length}`, ...tasks.map((task) => `${icons[task.status]} ${task.title}`)].join(
    "\n",
  );
}

export const postLimits = {
  slack: MAX_DIRECT_SLACK_POST_LENGTH,
  telegram: MAX_TELEGRAM_TEXT_LENGTH,
  discord: MAX_DISCORD_TEXT_LENGTH,
};

export function postLength(provider: MessengerProvider, text: string, initialTasks = 0) {
  // Leave room for the counter to grow from 0/10 to 10/10.
  const extra = initialTasks >= 10 ? 1 : 0;

  return (provider === "telegram" ? Array.from(text).length : text.length) + extra;
}

export function checkPostLength(provider: MessengerProvider, text: string, initialTasks = 0) {
  const limit = postLimits[provider];
  const length = postLength(provider, text, initialTasks);

  if (!text.trim() || length > limit)
    throw new Invalid(`Enter a ${messengerLabel(provider)} message of up to ${limit} characters.`);
}

export function applyPostEdit(provider: MessengerProvider, previous: PostContent, edit: PostEdit): PostContent {
  let body = previous.body;
  const tasks = [...previous.tasks];

  if (edit.updates) {
    const seen = new Set<number>();

    for (const { item, status } of edit.updates) {
      const task = tasks[item - 1];

      if (!task || seen.has(item)) throw new Invalid("Choose distinct item numbers from this checklist.");
      seen.add(item);
      tasks[item - 1] = { ...task, status };
    }
  } else {
    if (tasks.length)
      throw new Invalid("Change only task statuses on a progress post. Send the final answer separately.");
    const { find, replace } = edit;

    if (!find || replace === undefined || !body.includes(find) || body.indexOf(find) !== body.lastIndexOf(find))
      throw new Invalid("Choose text that occurs exactly once in this message.");
    body = body.replace(find, () => replace);
  }

  const next = { body, tasks };
  const text = renderPost(next);

  if (text === renderPost(previous)) throw new Invalid("The message already has this content. No edit is needed.");
  checkPostLength(provider, text);

  return next;
}
