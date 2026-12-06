import type { ui } from "@canopy/contracts";
import type { BotView } from "@canopy/domain/bot-chat";
import { formatLocalDateTime } from "#lib/shared/format.ts";

export function localTime(iso: string) {
  const date = new Date(iso);

  return Number.isNaN(date.valueOf()) ? "" : formatLocalDateTime(date);
}

export * from "@canopy/client-state/room-view";

export function roomParticipants(room: ui.BotRoom, bots: ReadonlyMap<string, BotView>): BotView[] {
  return room.members.map(({ botId, name }) => bots.get(botId) ?? { id: botId, name, kind: "bot" });
}
