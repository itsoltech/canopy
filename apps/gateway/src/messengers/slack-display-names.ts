import { Predicate } from "effect";
import { slackRequest, SlackMessengerError, type SlackTransport } from "./slack-http.ts";
import type { MessengerEvent } from "./types.ts";

type Method = "users.info" | "conversations.info";

async function lookup(method: Method, id: string, token: string, signal: AbortSignal, transport?: SlackTransport) {
  const fields = new URLSearchParams(method === "users.info" ? { user: id } : { channel: id });
  const { user, channel } = await slackRequest(method, token, fields, signal, transport);

  if (method === "users.info") {
    if (!user || Predicate.isString(user) || user.id !== id || user.deleted) return;

    return user.profile?.display_name?.trim() || user.real_name?.trim() || user.name;
  }

  return channel && !Predicate.isString(channel) && channel.id === id ? channel.name : undefined;
}

/** One leased account. Socket ACKs and dispatch never wait for the optional Web API calls. */
export class SlackDisplayNames {
  readonly #pending = new Set<Promise<void>>();
  readonly #cache = new Map<string, { expires: number; name: Promise<string | undefined> }>();
  readonly #retryAt = new Map<Method, number>();

  constructor(
    private readonly token: string,
    private readonly signal: AbortSignal,
    private readonly transport: SlackTransport | undefined,
    private readonly save: (event: MessengerEvent) => Promise<void>,
  ) {}

  #name(method: Method, id: string) {
    const now = Date.now();
    const key = method + ":" + id;
    const cached = this.#cache.get(key);

    if (cached && cached.expires > now) return cached.name;

    if ((this.#retryAt.get(method) ?? 0) > now) return;

    const name = lookup(method, id, this.token, this.signal, this.transport).catch((error) => {
      if (error instanceof SlackMessengerError && error.retryAfterMs)
        this.#retryAt.set(method, Date.now() + error.retryAfterMs);

      return undefined;
    });

    if (this.#cache.size >= 1000) this.#cache.delete(this.#cache.keys().next().value ?? "");
    this.#cache.set(key, { expires: now + 15 * 60_000, name });

    return name;
  }

  record(event: MessengerEvent) {
    if (this.signal.aborted || this.#pending.size >= 32) return;

    const task = this.#record(event)
      .catch(() => {
        // Losing the lease or closing the database must not reject an already admitted message.
      })
      .finally(() => this.#pending.delete(task));

    this.#pending.add(task);
  }

  async #record(event: MessengerEvent) {
    const [authorName, channelName] = await Promise.all([
      this.#name("users.info", event.authorId),
      event.direct ? undefined : this.#name("conversations.info", event.channelId),
    ]);

    if (this.signal.aborted || (!authorName && !channelName)) return;
    await this.save({ ...event, ...(authorName && { authorName }), ...(channelName && { channelName }) });
  }

  close() {
    return Promise.all(this.#pending);
  }
}
