import { MentionKind } from "@canopy/contracts";
import { fuzzyRank } from "@canopy/domain";
import type { TriggerChar } from "#lib/features/mentions/editor.ts";
import type { MentionData } from "#lib/features/mentions/kinds.ts";
import type { MentionSourceSet } from "#lib/features/mentions/sources.svelte.ts";
import type { ParticipantView } from "@canopy/domain/bot-chat";
import { botList } from "#lib/features/bots/bot-list.svelte.ts";
import { botParticipant } from "#lib/features/bots/live.ts";
import { botMentionHtml } from "#lib/features/bots/mention-chip.ts";
import { memberLabel, type RoomBot } from "@canopy/client-state/room-members";

export class RoomMentionSources implements MentionSourceSet {
  readonly presentation = { "@": { label: "Group members", empty: "No matching group members." } };
  #query = $state<string>();

  get choosing() {
    return this.#query !== undefined;
  }

  constructor(private readonly members: () => readonly RoomBot[]) {}

  get results() {
    const members = this.members();

    return {
      options: fuzzyRank(this.#query ?? "", members, (member) => [member.name, member.botId]).map(
        ({ item, match }) => ({
          key: item.botId,
          title: item.name,
          detail: memberLabel(item, members) === item.name ? "" : item.botId,
          indices: match.indices,
          group: "Group members",
          data: { kind: MentionKind.BOT, name: item.botId, label: item.name, isDir: false, source: "", path: "" },
        }),
      ),
      loading: false,
      error: undefined,
    };
  }

  // Keep pasted bot IDs intact so the composer can flag a recipient who has left the group.
  accepts = (mention: MentionData) => mention.kind === MentionKind.BOT && Boolean(mention.name);

  participant(id: string, fallback: string): ParticipantView {
    const bot = botList.list.find((item) => item.id === id);
    const members = this.members();
    const member = members.find((item) => item.botId === id);
    const name = member ? memberLabel(member, members) : fallback;

    return bot ? { ...botParticipant(bot), name } : { id, kind: "bot", name };
  }

  renderMention = (mention: MentionData) => {
    const member = this.members().find((m) => m.botId === mention.name);
    const data = member ? { ...mention, label: member.name } : mention;

    return botMentionHtml(data, this.participant(data.name, data.label));
  };

  query(_char: TriggerChar, query: string) {
    this.#query = query;
  }

  close() {
    this.#query = undefined;
  }
}
