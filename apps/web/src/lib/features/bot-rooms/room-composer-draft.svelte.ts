import type { ui } from "@canopy/contracts";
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
  excerpt = $state("");

  constructor(room: ui.BotRoom) {
    this.lead = room.leadBotId;
    this.selected = room.members.length <= 4 ? room.members.map((m) => m.botId) : this.lead ? [this.lead] : [];
  }

  get leadNeeded() {
    return this.mode === "synthesis" || this.mode === "consultation";
  }

  routingIssue() {
    if (this.mode === "note") return "";

    if (!Number.isInteger(this.minutes) || this.minutes < 1 || this.minutes > 1440)
      return "Choose a collection time between 1 minute and 24 hours.";

    if (this.leadNeeded && !this.lead) return "Choose a lead.";

    if (this.mode !== "consultation" && !this.recipients().length) return "Choose recipients.";

    return "";
  }

  route(room: ui.BotRoom) {
    if (this.mode === "note") return "Note · No reply";

    const recipients = this.recipients();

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

  recipients() {
    if (this.mode === "note") return [];

    return this.selected.filter((id) => this.mode !== "consultation" || id !== this.lead);
  }
}
