import type { Mention, ui } from "@canopy/contracts";
import {
  DEFAULT_ROOM_FOLLOWUPS,
  initialRoomRecipients,
  roomNeedsLead,
  roomRecipients,
  roomResponseLabel,
  roomRoutingIssue,
} from "@canopy/client-state/room-composer";
import { retryKey, type MaterialSelection } from "./api.ts";

export class RoomComposerDraft {
  readonly key = retryKey();
  mode = $state("opinions");
  selected = $state<string[]>([]);
  lead = $state("");
  minutes = $state(15);
  followUpTurns = $state(DEFAULT_ROOM_FOLLOWUPS);
  workspace = $state("");
  materials = $state<MaterialSelection[]>([]);
  previews = $state.raw<ui.BotRoomMaterialPreview[]>([]);
  text = $state("");
  mentions = $state.raw<Mention[]>([]);
  excerpt = $state("");

  constructor(room: ui.BotRoom) {
    this.lead = room.leadBotId;
    this.selected = initialRoomRecipients(room);
  }

  get leadNeeded() {
    return roomNeedsLead(this.mode);
  }

  routingIssue(room: ui.BotRoom, missingWorkspace: boolean) {
    return this.mode !== "note" && missingWorkspace
      ? "This workspace is unavailable. Change the workspace in message options."
      : roomRoutingIssue(room, this);
  }
  route(room: ui.BotRoom) {
    return roomResponseLabel(room, this);
  }
  recipients(room: ui.BotRoom) {
    return roomRecipients(room, this);
  }
}
