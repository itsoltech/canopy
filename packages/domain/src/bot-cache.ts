import { toBinary } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";

export const botCacheLimits = { count: 16, bytes: 32 * 1024 * 1024, entry: 8 * 1024 * 1024 };
export const botViewKey = (kind: "chat" | "exchange", id: string) => `${kind}_${id}`;

export const botHistoryDirectory = (list: readonly bots.Bot[]) =>
  new Map(list.flatMap((bot) => (bot.archived ? [] : [[bot.id, bot.historyGeneration] as const])));

export function matchesBotHistory(view: bots.BotCachedView, directory: ReadonlyMap<string, string>) {
  const chat = view.conversation?.bot;

  if (chat) return directory.get(chat.id) === chat.historyGeneration;
  const participants = new Map(view.exchange?.participants.map((bot) => [bot.id, bot.historyGeneration]));

  // Older exchange projections identified their bots only through message ownership.
  for (const message of view.exchange?.messages ?? [])
    if (!participants.has(message.botId)) participants.set(message.botId, "");

  return [...participants].every(([id, generation]) => directory.get(id) === generation);
}

export const sameBotDirectory = (a: ReadonlyMap<string, string> | undefined, b: ReadonlyMap<string, string>) =>
  a?.size === b.size && [...b].every(([id, generation]) => a.get(id) === generation);

/** Separate from thread budgets: bot chats and exchanges compete in one bounded LRU. */
export class BotViewCache {
  #entries = new Map<string, { view: bots.BotCachedView; bytes: number }>();
  #bytes = 0;
  #available: Map<string, string> | undefined;

  constructor(readonly limits = botCacheLimits) {}

  get(key: string) {
    const entry = this.#entries.get(key);

    if (!entry) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry);

    return entry.view;
  }

  set(view: bots.BotCachedView, bytes = toBinary(bots.BotCachedViewSchema, view).byteLength) {
    if (this.#available && !matchesBotHistory(view, this.#available)) return;
    this.delete(view.key);
    const participants = view.conversation?.bot ? [view.conversation.bot] : (view.exchange?.participants ?? []);

    if (bytes > this.limits.entry || bytes > this.limits.bytes || participants.some((bot) => bot.archived)) return;
    this.#entries.set(view.key, { view, bytes });
    this.#bytes += bytes;

    while (this.#entries.size > this.limits.count || this.#bytes > this.limits.bytes) {
      const oldest = this.#entries.keys().next().value;

      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }

  reconcile(list: readonly bots.Bot[]) {
    const available = botHistoryDirectory(list);

    if (sameBotDirectory(this.#available, available)) return false;
    this.#available = available;

    for (const [key, { view }] of this.#entries) if (!matchesBotHistory(view, available)) this.delete(key);

    return true;
  }

  delete(key: string) {
    this.#bytes -= this.#entries.get(key)?.bytes ?? 0;
    this.#entries.delete(key);
  }

  clear() {
    this.#entries.clear();
    this.#bytes = 0;
    this.#available = undefined;
  }
}
