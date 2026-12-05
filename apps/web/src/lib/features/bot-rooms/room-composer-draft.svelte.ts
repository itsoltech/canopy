import { MentionKind, type Mention, type ui } from "@canopy/contracts";
import { memberLabel } from "./members.ts";
import { retryKey, type MaterialSelection } from "./api.ts";

export class RoomComposerDraft {
  readonly key = retryKey();
  mode = $state("opinions");
  selected = $state<string[]>([]);
  lead = $state("");
  minutes = $state(15);
  workspace = $state("");
  materials = $state<MaterialSelection[]>([]);
  previews = $state.raw<ui.BotRoomMaterialPreview[]>([]);
  text = $state("");
  mentions = $state.raw<Mention[]>([]);
  excerpt = $state("");

  constructor(room: ui.BotRoom) {
    this.lead = room.leadBotId;
    this.selected = room.members.length <= 4 ? room.members.map((m) => m.botId) : this.lead ? [this.lead] : [];
  }

  get leadNeeded() {
    return this.mode === "synthesis" || this.mode === "consultation";
  }

  routingIssue(room: ui.BotRoom) {
    if (this.mode === "note") return "";

    if (!Number.isInteger(this.minutes) || this.minutes < 1 || this.minutes > 1440)
      return "Choose a collection time between 1 minute and 24 hours.";

    if (this.leadNeeded && !this.lead) return "Choose a lead.";

    if (this.mode === "opinions") {
      if (!room.members.length) return "Add a room member or post a note.";

      const missing = this.mentions.find(
        (m) => m.kind === MentionKind.BOT && !room.members.some((member) => member.botId === m.name),
      );

      if (missing)
        return `@${missing.label} is no longer in this room. Remove the mention and choose who should reply.`;
    }

    if (this.mode !== "consultation" && !this.recipients(room).length) return "Choose recipients.";

    if (this.recipients(room).length > (this.mode === "opinions" ? 32 : 4)) return "Too many recipients.";

    return "";
  }

  route(room: ui.BotRoom) {
    if (this.mode === "note") return "Note · No reply";

    const recipients = this.recipients(room);

    const names = room.members
      .filter((m) => recipients.includes(m.botId))
      .map((m) => memberLabel(m, room.members))
      .join(", ");

    const lead = room.members.find((m) => m.botId === this.lead);
    const leadName = lead ? memberLabel(lead, room.members) : "Choose a lead";

    if (this.mode === "consultation") return `Lead: ${leadName}${names ? " · May consult " + names : ""}`;

    const to = names ? "To: " + names : "Choose recipients";

    return this.mode === "synthesis" ? `${to} · Synthesis: ${leadName}` : to;
  }

  recipients(room: ui.BotRoom) {
    if (this.mode === "note") return [];

    if (this.mode === "opinions") {
      const mentioned = new Set(this.mentions.filter((m) => m.kind === MentionKind.BOT).map((m) => m.name));

      return room.members.filter((m) => !mentioned.size || mentioned.has(m.botId)).map((m) => m.botId);
    }

    return this.selected.filter((id) => this.mode !== "consultation" || id !== this.lead);
  }
}
