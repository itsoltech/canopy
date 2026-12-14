import type { DiscordGuild } from "./discord-presence.ts";

/** This call's opt-ins only. Use fresh labels instead of Discord user IDs in model input. */
export class DiscordParticipants {
  readonly #labels = new Map<string, string>();
  #next = 1;
  #forget?: (id: string) => void;

  constructor(
    private readonly guild: DiscordGuild,
    private readonly channel: string,
    private readonly owner: string,
    private readonly bot: string,
  ) {
    this.#labels.set(owner, "owner");
  }

  onRevoke = (forget: (id: string) => void) => {
    this.#forget = forget;
  };

  present(id: string) {
    const user = this.guild.users.get(id);

    return !!user && user.channel === this.channel && !user.bot && id !== this.bot;
  }

  allowed = (id: string) => this.#labels.has(id) && this.present(id);

  consent(id: string, granted: boolean) {
    if (!granted) {
      if (!this.#labels.delete(id)) return false;
      this.#forget?.(id);
    } else {
      if (this.#labels.has(id) || !this.present(id)) return false;
      this.#labels.set(id, "guest-" + this.#next++);
    }

    return true;
  }

  snapshot(speakers: string[]) {
    const participants = [...this.#labels.keys()]
      .filter(this.allowed)
      .sort(
        (a, b) =>
          Number(b === this.owner) - Number(a === this.owner) ||
          Number(speakers.includes(b)) - Number(speakers.includes(a)),
      );

    return JSON.stringify({
      server: this.guild.name,
      voiceChannel: this.guild.channels.get(this.channel),
      ownerId: "owner",
      participants: participants.slice(0, 20).map((id) => ({
        id: this.#labels.get(id),
        name: this.guild.users.get(id)?.name.slice(0, 40),
      })),
      count: participants.length,
      speakingIds: speakers.flatMap((id) => (this.allowed(id) ? [this.#labels.get(id)] : [])),
    });
  }
}
