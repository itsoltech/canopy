import type { Item, ui } from "@canopy/contracts";

/** Codex echoes an internal request when speech triggers work. A typed message or steer is never that request. */
export function voiceDelegation(turn: ui.Turn | undefined, item: Item | undefined): string | undefined {
  if (turn?.trigger !== "provider" || turn.inputText || turn.messageText || item?.parentItemId) return;
  const content = item?.content;

  if (content?.case !== "userMessage") return;
  const { text, clientId } = content.value;

  if (clientId && clientId !== turn.id) return;

  return text.trimStart().startsWith("<realtime_delegation>") ? text : undefined;
}

/** Pair only the separate spoken item. Never use text extracted from a private request as a transcript. */
export function matchesSpeech(request: string, item: Item | undefined): boolean {
  const content = item?.content;

  if (content?.case !== "userMessage" || content.value.clientId) return false;
  const text = content.value.text.trim();

  return Boolean(text) && request.includes(`<input>${text}</input>`);
}

type TranscriptEntry = Pick<ui.TimelineItem, "turnId" | "item">;

export function isStandaloneMessage<T extends TranscriptEntry>(entry: T): entry is T & { item: Item; turnId: "" } {
  const { item } = entry;

  if (entry.turnId || !item || item.parentItemId) return false;
  const { content } = item;

  return content.case === "agentMessage" || (content.case === "userMessage" && !content.value.clientId);
}

/** Only visible conversation moves speech into a turn. A late tool update must not pull it backwards. */
export function isTurnMessage({ turnId, item }: TranscriptEntry): boolean {
  if (!turnId || !item || item.parentItemId) return false;
  const { content } = item;

  if (content.case === "agentMessage") return Boolean(content.value.text.trim());

  return content.case === "userMessage" && Boolean(content.value.clientId) && content.value.clientId !== turnId;
}
