import type { ui } from "@canopy/contracts";
import type { BotView, ConversationView } from "@canopy/domain/bot-chat";
import { queries, revalidateEvery, SharedRead } from "#lib/shared/queries.svelte.ts";
import { listActiveRooms } from "./api.ts";

export function activeRoomRead(scope: string, projects: readonly ui.Project[]) {
  const ids = projects.flatMap((p) => (p.kind === "project" && !p.archivedAt ? [p.id] : [])).sort();

  return new SharedRead(queries, `ListBotRooms:${JSON.stringify([scope, ids])}`, () => listActiveRooms(ids), 0);
}

/** Local edits invalidate immediately. A visible tab also picks up changes made on another client. */
export function followActiveRooms(key: string) {
  const refresh = () => queries.invalidate(key);

  const refreshVisible = () => {
    if (!document.hidden && navigator.onLine) refresh();
  };

  const stop = revalidateEvery(key, 15_000);
  window.addEventListener("bot-rooms-changed", refresh);
  window.addEventListener("focus", refreshVisible);
  window.addEventListener("online", refreshVisible);
  document.addEventListener("visibilitychange", refreshVisible);

  return () => {
    stop();
    window.removeEventListener("bot-rooms-changed", refresh);
    window.removeEventListener("focus", refreshVisible);
    window.removeEventListener("online", refreshVisible);
    document.removeEventListener("visibilitychange", refreshVisible);
  };
}

export function roomConversation(room: ui.BotRoom, bots: ReadonlyMap<string, BotView>): ConversationView {
  const last = room.lastMessage;
  const at = last && new Date(last.createdAt);

  return {
    id: room.id,
    kind: "group",
    title: room.name,
    bots: room.members.map(({ botId, name }) => bots.get(botId) ?? { id: botId, name, kind: "bot" }),
    unread: 0,
    pinned: false,
    ...(last &&
      at &&
      Number.isFinite(at.getTime()) && {
        lastMessage: {
          text: last.text || "Shared material",
          senderId: last.system ? "" : last.authorBotId || "me",
          at,
        },
      }),
  };
}
