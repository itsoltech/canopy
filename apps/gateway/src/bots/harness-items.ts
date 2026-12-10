import { ItemDeltaField, ItemStatus, TurnOutcome, type ThreadEvent } from "@canopy/contracts";

export const replyStreamKey = "chat:reply-stream";
const replyItemPrefix = "chat:reply-item:";
const completedKey = "chat:completed-reply";
const finalKey = "chat:final-reply";
const projectionKey = "chat:reply-projection";

type Items = Record<string, string | null>;

export const needsHarnessItemReplay = (items: Items) =>
  !Object.hasOwn(items, projectionKey) && Object.keys(items).length > 0;

function clearReplyStream(items: Items) {
  for (const key of Object.keys(items)) {
    if (key.startsWith(replyItemPrefix)) delete items[key];
  }

  delete items[replyStreamKey];
}

/** Completed items carry the response snapshot. Deltas remain visible while typing and on Stop. */
export function updateHarnessItems(items: Items, event: ThreadEvent) {
  items[projectionKey] = null;
  const body = event.body;

  if (body.case === "notice" && body.value.code === "event_quarantined")
    items[`quarantine:${event.eventId}`] = body.value.message;

  if (body.case === "turnFinished" && body.value.outcome === TurnOutcome.COMPLETED) clearReplyStream(items);

  if (body.case === "itemStarted" || body.case === "itemCompleted") {
    const item = body.value.item;

    if (!item || item.content.case === undefined) return;
    const excluded = `chat:excluded:${item.itemId}`;
    const finalItem = `chat:final-item:${item.itemId}`;
    const message = item.content.case === "agentMessage" ? item.content.value : undefined;

    if (item.parentItemId || !message || (message.phase && message.phase !== "final_answer")) {
      const boundary = body.case === "itemStarted" || !Object.hasOwn(items, excluded);
      items[excluded] = null;
      delete items[replyItemPrefix + item.itemId];

      if (!item.parentItemId && boundary) {
        clearReplyStream(items);

        if (!Object.hasOwn(items, finalKey)) delete items[completedKey];
      }
    } else if (message.phase === "final_answer" || !Object.hasOwn(items, excluded)) {
      if (message.phase === "final_answer") items[finalItem] = null;

      if (body.case === "itemStarted") {
        if (!Object.hasOwn(items, finalKey)) delete items[completedKey];

        if (message.text) items[replyItemPrefix + item.itemId] = message.text;
      } else {
        const final = Object.hasOwn(items, finalItem);

        if (
          (item.status === ItemStatus.COMPLETED || item.status === ItemStatus.UNSPECIFIED) &&
          (final || !Object.hasOwn(items, finalKey))
        ) {
          items[completedKey] = message.text;

          if (final) items[finalKey] = null;
        }

        delete items[replyItemPrefix + item.itemId];
      }
    }

    if (!Object.keys(items).some((key) => key.startsWith(replyItemPrefix))) delete items[replyStreamKey];

    return;
  }

  if (body.case === "itemDelta" && body.value.field === ItemDeltaField.TEXT) {
    const { itemId, chunk } = body.value;

    if (Object.hasOwn(items, `chat:excluded:${itemId}`)) return;

    const key = replyItemPrefix + itemId;
    items[key] = (items[key] ?? "") + chunk;

    if (!Object.hasOwn(items, finalKey)) delete items[completedKey];

    if (chunk.trim()) items[replyStreamKey] = null;
  }
}

export function completedHarnessReply(items: Items) {
  return items[completedKey] ?? "";
}

export function harnessReplyText(items: Items) {
  const values = Object.entries(items);
  const partial = values.flatMap(([key, text]) => (key.startsWith(replyItemPrefix) && text ? [text] : []));
  const reply = items[completedKey] ?? partial.join("\n");
  const notices = values.flatMap(([key, text]) => (key.startsWith("quarantine:") && text ? [text] : []));

  return [reply, ...notices].filter(Boolean).join("\n");
}
