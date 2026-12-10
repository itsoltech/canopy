import type { bots } from "@canopy/contracts";
import type { PersistentBotCache } from "../storage/bot-cache";

/** The last known bots of this pairing, including a creation confirmed before the list refreshes. */
export class BotDirectory {
  #bots: bots.Bot[] = [];
  #listed = false;
  #listeners = new Set<() => void>();

  constructor(private readonly cache: PersistentBotCache | null) {}

  snapshot = () => this.#bots;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => this.#listeners.delete(listener);
  };

  replace(list: bots.Bot[]) {
    this.#listed = true;
    this.#publish(list);
  }

  created(bot: bots.Bot) {
    if (!this.#bots.some((row) => row.id === bot.id)) this.#publish([...this.#bots, bot]);
  }

  #publish(list: bots.Bot[]) {
    if (list === this.#bots) return;
    this.#bots = list;

    // A creation can arrive before ListBots. Missing peers in that partial list still own cached history.
    if (this.#listed) void this.cache?.reconcile(list).catch(() => {});

    for (const listener of this.#listeners) listener();
  }
}
