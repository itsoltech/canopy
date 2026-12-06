import type { ui } from "@canopy/contracts";
import type { BotView, ConversationView } from "@canopy/domain/bot-chat";
import { queries, revalidateEvery, SharedRead } from "#lib/shared/queries.svelte.ts";
import { listSidebarRooms, onRoomArchived } from "./api.ts";
import { roomParticipants } from "./room-view.ts";

export function sidebarRoomRead(scope: string, legacyProjects: readonly ui.Project[]) {
  const ids = legacyProjects.flatMap((p) => (p.kind === "project" && !p.archivedAt ? [p.id] : [])).sort();

  return new SharedRead(queries, `ListBotRooms:${JSON.stringify([scope, ids])}`, () => listSidebarRooms(ids), 0);
}

/** Local edits invalidate immediately. A visible tab also picks up changes made on another client. */
export function followSidebarRooms(key: string) {
  const refresh = () => queries.invalidate(key);

  const refreshVisible = () => {
    if (!document.hidden && navigator.onLine) refresh();
  };

  const stop = revalidateEvery(key, 15_000);

  const stopArchive = onRoomArchived(({ room }) => {
    const current = queries.snapshot<ui.BotRoom[]>(key).data;

    if (room && current?.some((item) => item.id === room.id))
      queries.set(
        key,
        current.map((item) => (item.id === room.id ? room : item)),
      );
  });

  window.addEventListener("bot-rooms-changed", refresh);
  window.addEventListener("focus", refreshVisible);
  window.addEventListener("online", refreshVisible);
  document.addEventListener("visibilitychange", refreshVisible);

  return () => {
    stop();
    stopArchive();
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
    bots: roomParticipants(room, bots),
    unread: 0,
    pinned: false,
    archived: room.archived,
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
