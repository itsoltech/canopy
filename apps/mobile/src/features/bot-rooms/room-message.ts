import { create, equals } from "@bufbuild/protobuf";
import { type Mention, ui } from "@canopy/contracts";
import {
  DEFAULT_ROOM_FOLLOWUPS,
  initialRoomRecipients,
  roomNeedsLead,
  roomRecipients,
  roomRoutingIssue,
} from "@canopy/client-state/room-composer";
import type { MessageValue } from "../composer/message-value";

export type RoomMode = "opinions" | "synthesis" | "consultation" | "note";

export interface RoomMessageOptions {
  mode: RoomMode;
  lead: string;
  selected: string[];
  minutes: string;
  followUpTurns: string;
  workspace: string;
  materials: ui.BotRoomMaterialSelection[];
}

export function defaultRoomOptions(room: ui.BotRoom): RoomMessageOptions {
  return {
    mode: "opinions",
    lead: room.leadBotId,
    selected: initialRoomRecipients(room),
    minutes: "15",
    followUpTurns: String(DEFAULT_ROOM_FOLLOWUPS),
    workspace: "",
    materials: [],
  };
}

export function reviewRoomOptions(
  room: ui.BotRoom,
  options: RoomMessageOptions,
  keepNote: boolean,
): RoomMessageOptions {
  const members = new Set(room.members.map((member) => member.botId));

  return {
    ...options,
    mode: keepNote ? "note" : options.mode,
    selected: options.selected.filter((id) => members.has(id)),
    lead: members.has(options.lead) ? options.lead : "",
    materials: [],
    workspace: "",
  };
}

export function routing(options: RoomMessageOptions, mentions: readonly Mention[]) {
  return {
    ...options,
    minutes: /^\d+$/.test(options.minutes) ? Number(options.minutes) : NaN,
    followUpTurns: /^\d+$/.test(options.followUpTurns) ? Number(options.followUpTurns) : NaN,
    mentions,
  };
}

export interface RoomMessageDraft {
  value: MessageValue;
  options: RoomMessageOptions;
  quote?: ui.BotRoomEntry | undefined;
  excerpt: string;
}

export function prepareRoomMessage(room: ui.BotRoom, draft: RoomMessageDraft, answerAvailable: boolean) {
  const { options, value, quote } = draft;
  const previous = quote !== undefined && quote.epoch !== room.epoch;
  const answer = !previous && quote?.kind === "question_to_owner";
  const text = [previous && draft.excerpt.trim(), value.text.trim()].filter(Boolean).join("\n\n");
  const targets = routing(options, value.mentions);
  const mode = answer ? "note" : options.mode;
  const issue = answer ? (answerAvailable ? "" : "This question is closed.") : roomRoutingIssue(room, targets);
  const materials = answer ? [] : options.materials;

  const ready =
    !room.archived && !issue && text.length <= 32000 && (Boolean(text) || (mode === "note" && materials.length > 0));

  return {
    issue: text.length > 32000 ? "Shorten the message to 32,000 characters." : issue,
    ready,
    answer,
    request: create(ui.PostBotRoomMessageRequestSchema, {
      roomId: room.id,
      expectedEpoch: room.epoch,
      mode,
      text,
      recipientBotIds: answer ? [] : roomRecipients(room, targets),
      leadBotId: roomNeedsLead(mode) ? options.lead : undefined,
      quoteEntryId: !previous ? quote?.id : undefined,
      collectionMinutes: mode !== "note" ? targets.minutes : undefined,
      maxFollowUpTurns: mode === "opinions" && room.members.length > 1 ? targets.followUpTurns : undefined,
      workspaceId: mode !== "note" ? options.workspace || undefined : undefined,
      materials,
    }),
  };
}

export function sameRoomQuote(source: ui.BotRoomEntry, current: ui.BotRoomEntry | undefined) {
  return current !== undefined && equals(ui.BotRoomEntrySchema, source, current);
}
