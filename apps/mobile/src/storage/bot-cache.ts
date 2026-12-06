import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import {
  BotViewCache,
  botCacheLimits,
  matchesBotHistory,
  botHistoryDirectory,
  sameBotDirectory,
} from "@canopy/client-state/bot-cache";
import type { ThreadCacheStorage, CacheFile } from "./thread-cache";
import { clearPairingCache } from "./thread-cache";

/** Start both close fences synchronously, before awaiting either disk deletion or credential removal. */
export function clearPairedHistory(
  caches: readonly ({ close(): Promise<void> } | null)[],
  forget: () => Promise<void>,
) {
  return clearPairingCache(
    {
      close: async () => {
        await Promise.all(caches.map((cache) => cache?.close()));
      },
    },
    forget,
  );
}

/** Bot chats/exchanges share a separate 16-view/32 MiB disk budget. Pairing owns the lifetime fence. */
export class PersistentBotCache {
  #memory = new BotViewCache({ count: 6, bytes: 16 * 1024 * 1024, entry: botCacheLimits.entry });
  #writing: Promise<void> = Promise.resolve();
  #closed = false;
  #available: Map<string, string> | undefined;
  #meta = new Map<string, bots.BotCachedView>();

  constructor(
    readonly storage: ThreadCacheStorage,
    readonly limits = botCacheLimits,
  ) {}

  peek(key: string) {
    return this.#closed ? undefined : this.#memory.get(key);
  }

  load(key: string): Promise<bots.BotCachedView | undefined> {
    return this.#serial(async () => {
      if (this.#closed) return undefined;
      const cached = this.peek(key);

      if (cached) return this.#allowed(cached) ? cached : undefined;
      const entry = (await this.#trim()).find((file) => file.id === key);

      if (!entry) return undefined;

      try {
        const bytes = await this.storage.read(entry.name);
        const view = fromBinary(bots.BotCachedViewSchema, bytes);

        if (view.key !== key || !validView(view) || !this.#allowed(view)) throw new Error("Invalid cached bot view");

        if (this.#closed) return undefined;
        this.#memory.set(view, bytes.length);
        await this.storage.touch(entry.name, key);

        return !this.#closed && this.#allowed(view) ? view : undefined;
      } catch {
        this.#meta.delete(entry.name);
        await this.storage.remove(entry.name);

        return undefined;
      }
    });
  }

  save(view: bots.BotCachedView): Promise<void> {
    if (this.#closed) return Promise.resolve();

    if (!validView(view)) return Promise.resolve();

    if (!this.#allowed(view)) return Promise.resolve();
    const bytes = toBinary(bots.BotCachedViewSchema, view);
    this.#memory.set(view, bytes.length);

    return this.#serial(async () => {
      if (this.#closed || !this.#allowed(view)) return;
      const canWrite = bytes.length <= this.limits.entry && bytes.length <= this.limits.bytes;
      const existing = await this.storage.list();
      const previous = existing.filter((file) => file.id === view.key);

      if (canWrite) await this.storage.write(view.key, bytes);

      for (const file of previous) {
        this.#meta.delete(file.name);
        await this.storage.remove(file.name);
      }

      await this.#trimEntries(
        existing.filter((file) => file.id !== view.key),
        canWrite ? bytes.length : 0,
        canWrite ? 1 : 0,
      );
    });
  }

  delete(key: string): Promise<void> {
    this.#memory.delete(key);

    return this.#serial(async () => {
      for (const file of await this.storage.list())
        if (file.id === key) {
          this.#meta.delete(file.name);
          await this.storage.remove(file.name);
        }
    });
  }

  reconcile(list: readonly bots.Bot[]): Promise<void> {
    const available = botHistoryDirectory(list);

    if (sameBotDirectory(this.#available, available)) return Promise.resolve();
    this.#available = available;
    this.#memory.reconcile(list);

    return this.#serial(async () => {
      for (const file of await this.storage.list()) {
        try {
          const cached = this.#meta.get(file.name) ?? this.peek(file.id);
          const view = cached ?? fromBinary(bots.BotCachedViewSchema, await this.storage.read(file.name));

          if (!this.#allowed(view)) {
            this.#meta.delete(file.name);
            await this.storage.remove(file.name);
          } else {
            this.#meta.set(file.name, stripPayload(view));
          }
        } catch {
          this.#meta.delete(file.name);
          await this.storage.remove(file.name);
        }
      }
    });
  }

  close(): Promise<void> {
    this.#closed = true;
    this.#memory.clear();
    this.#meta.clear();

    return this.#serial(() => this.storage.clear());
  }

  #allowed(view: bots.BotCachedView) {
    const participants = view.conversation?.bot ? [view.conversation.bot] : (view.exchange?.participants ?? []);
    const available = this.#available;

    return !participants.some((bot) => bot.archived) && (!available || matchesBotHistory(view, available));
  }

  async #trim() {
    return this.#trimEntries(await this.storage.list(), 0, 0);
  }

  async #trimEntries(listed: CacheFile[], incomingBytes: number, incomingCount: number) {
    const files = [...listed].sort((a, b) => b.accessed - a.accessed);
    const kept: CacheFile[] = [];
    let bytes = incomingBytes;

    for (const file of files) {
      if (
        file.bytes > this.limits.entry ||
        kept.length + incomingCount >= this.limits.count ||
        bytes + file.bytes > this.limits.bytes ||
        kept.some((entry) => entry.id === file.id)
      ) {
        this.#meta.delete(file.name);
        await this.storage.remove(file.name);
      } else {
        kept.push(file);
        bytes += file.bytes;
      }
    }

    return kept;
  }

  #serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#writing.then(run, run);
    this.#writing = next.then(
      () => {},
      () => {},
    );

    return next;
  }
}

function stripPayload(view: bots.BotCachedView): bots.BotCachedView {
  const seen = new Set(view.exchange?.participants.map((bot) => bot.id));
  const legacyBotIds: string[] = [];

  for (const message of view.exchange?.messages ?? []) {
    if (seen.has(message.botId)) continue;
    seen.add(message.botId);
    legacyBotIds.push(message.botId);
  }

  return create(bots.BotCachedViewSchema, {
    key: view.key,
    ...(view.conversation && { conversation: { bot: view.conversation.bot } }),
    ...(view.exchange && {
      exchange: {
        participants: view.exchange.participants,
        messages: legacyBotIds.map((botId) => ({ botId })),
      },
    }),
  });
}

function validView(view: bots.BotCachedView) {
  if (!/^(chat|exchange)_[a-z0-9_~-]+$/.test(view.key)) return false;

  return view.conversation
    ? !view.exchange && view.key === `chat_${view.conversation.bot?.id}`
    : !!view.exchange && view.key.startsWith("exchange_");
}
