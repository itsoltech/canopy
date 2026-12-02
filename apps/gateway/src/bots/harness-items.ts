import { ItemDeltaField, type ThreadEvent } from "@canopy/contracts";

export const replyStreamKey = "chat:reply-stream";
const replyItemPrefix = "chat:reply-item:";

function clearReplyStream(items: Record<string, string | null>) {
  for (const key of Object.keys(items)) {
    if (key.startsWith(replyItemPrefix)) delete items[key];
  }

  delete items[replyStreamKey];
}

/** Project reply deltas without treating completed text, commentary or quarantine notices as an active reply. */
export function updateHarnessItems(items: Record<string, string | null>, event: ThreadEvent) {
  const body = event.body;

  if (body.case === "notice" && body.value.code === "event_quarantined")
    items[`quarantine:${event.eventId}`] = body.value.message;

  if (body.case === "itemStarted" || body.case === "itemCompleted") {
    const item = body.value.item;

    if (!item || item.content.case === undefined) return;

    const commentaryKey = `chat:commentary:${item.itemId}`;

    if (item.content.case !== "agentMessage") {
      // Deltas carry only an item ID. Exclude non-message items across batches and reconnects.
      items[item.itemId] = null;

      if (body.case === "itemStarted") clearReplyStream(items);
    } else if (body.case === "itemStarted") {
      if (item.content.value.phase === "commentary") {
        items[commentaryKey] = null;
        clearReplyStream(items);
      }
    } else {
      items[item.itemId] = item.content.value.text;
      delete items[replyItemPrefix + item.itemId];

      if (!Object.keys(items).some((key) => key.startsWith(replyItemPrefix))) delete items[replyStreamKey];
    }

    return;
  }

  if (body.case === "itemDelta" && body.value.field === ItemDeltaField.TEXT) {
    const { itemId, chunk } = body.value;
    const previous = items[itemId];

    if (previous === null) return;

    items[itemId] = (previous ?? "") + chunk;

    if (chunk.trim() && !Object.hasOwn(items, `chat:commentary:${itemId}`)) {
      // Older gateways ignore null item values when assembling the reply.
      items[replyStreamKey] = null;
      items[replyItemPrefix + itemId] = null;
    }
  }
}

export function harnessReplyText(items: Record<string, string | null>) {
  return Object.values(items)
    .filter((text) => text !== null)
    .join("\n");
}
