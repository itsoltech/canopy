import { MentionKind, type Mention, type ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { memberLabel } from "./room-members.ts";

export const DEFAULT_ROOM_FOLLOWUPS = 8;
export const MAX_ROOM_FOLLOWUPS = 24;

export interface RoomRouting {
  readonly mode: string;
  readonly lead: string;
  readonly selected: readonly string[];
  readonly minutes: number;
  readonly followUpTurns?: number;
  readonly mentions: readonly Mention[];
}

/** Older gateways still return a project for their rooms and limit delegation to that project's workspaces. */
export function roomWorkspaceOptions(room: ui.BotRoom, projects: readonly ui.Project[]) {
  return projects
    .filter((p) => p.kind === "project" && !p.archivedAt && !p.nodeId && (!room.projectId || p.id === room.projectId))
    .flatMap((project) =>
      project.workspaces
        .filter((workspace) => !splitId(workspace.id).node)
        .map((workspace) => ({
          value: workspace.id,
          label: `${project.name} · ${workspace.label || workspace.rootPath}`,
          ...(workspace.label && workspace.label !== workspace.rootPath && { description: workspace.rootPath }),
        })),
    );
}

export function initialRoomRecipients(room: ui.BotRoom) {
  return room.members.length <= 4 ? room.members.map((m) => m.botId) : room.leadBotId ? [room.leadBotId] : [];
}

export function roomNeedsLead(mode: string) {
  return mode === "synthesis" || mode === "consultation";
}

export function roomRecipients(room: ui.BotRoom, draft: RoomRouting) {
  if (draft.mode === "note") return [];

  if (draft.mode === "opinions") {
    const mentioned = new Set(draft.mentions.filter((m) => m.kind === MentionKind.BOT).map((m) => m.name));

    return room.members.filter((m) => !mentioned.size || mentioned.has(m.botId)).map((m) => m.botId);
  }

  return draft.selected.filter((id) => draft.mode !== "consultation" || id !== draft.lead);
}

export function roomRoutingIssue(room: ui.BotRoom, draft: RoomRouting) {
  if (draft.mode === "note") return "";

  if (!Number.isInteger(draft.minutes) || draft.minutes < 1 || draft.minutes > 1440)
    return "Choose a collection time between 1 minute and 24 hours.";

  if (roomNeedsLead(draft.mode)) {
    if (!room.members.some((m) => m.botId === draft.lead)) return "Choose a lead.";

    if (draft.selected.some((id) => !room.members.some((m) => m.botId === id)))
      return "Review the selected group members.";
  }

  if (draft.mode === "opinions") {
    if (!room.members.length) return "Add a group member or post a note.";

    if (
      room.members.length > 1 &&
      draft.followUpTurns !== undefined &&
      (!Number.isInteger(draft.followUpTurns) || draft.followUpTurns < 0 || draft.followUpTurns > MAX_ROOM_FOLLOWUPS)
    )
      return `Choose between 0 and ${MAX_ROOM_FOLLOWUPS} follow-up turns.`;

    const missing = draft.mentions.find(
      (m) => m.kind === MentionKind.BOT && !room.members.some((member) => member.botId === m.name),
    );

    if (missing) return `@${missing.label} is no longer in this group. Remove the mention and choose who should reply.`;
  }

  if (draft.mode !== "consultation" && !roomRecipients(room, draft).length) return "Choose recipients.";

  if (roomRecipients(room, draft).length > (draft.mode === "opinions" ? 32 : 4)) return "Too many recipients.";

  return "";
}

export function roomResponseLabel(room: ui.BotRoom, draft: RoomRouting) {
  if (draft.mode === "note") return "Note · No reply";

  const recipients = roomRecipients(room, draft);

  const names = room.members
    .filter((m) => recipients.includes(m.botId))
    .map((m) => memberLabel(m, room.members))
    .join(", ");

  const lead = room.members.find((m) => m.botId === draft.lead);
  const leadName = lead ? memberLabel(lead, room.members) : "Choose a lead";

  if (draft.mode === "consultation") return `Lead: ${leadName}${names ? " · May consult " + names : ""}`;

  const to = names ? "To: " + names : "Choose recipients";

  return draft.mode === "synthesis" ? `${to} · Synthesis: ${leadName}` : to;
}
