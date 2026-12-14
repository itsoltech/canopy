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
