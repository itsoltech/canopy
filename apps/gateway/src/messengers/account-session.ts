import { SlackDisplayNames } from "./slack-display-names.ts";
import { DiscordPresence } from "./discord-presence.ts";
import { backgroundFailure } from "../background-failure.ts";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { messengerAdapter } from "./adapters.ts";
import { MessengerError } from "./messenger-error.ts";
import type { MessengerAdapter, MessengerTransport } from "./provider.ts";
import type { AccountLease, MessengerAccount, MessengerCredentials, OutboundMessage, OutboundResult } from "./types.ts";
import type { MessengerHost } from "./ports.ts";
import type { MessengerRuntime } from "./runtime.ts";

/** Messages one pump sends before yielding to the next poll. Each is claimed only when its turn comes. */
const SENDS_PER_PUMP = 10;

export const credentialKey = (credentials: MessengerCredentials) =>
  createHash("sha256").update(JSON.stringify(credentials)).digest("hex");

async function sendReply(
  adapter: MessengerAdapter,
  credentials: MessengerCredentials,
  message: OutboundMessage,
  signal: AbortSignal,
  transport: MessengerTransport | undefined,
): Promise<OutboundResult> {
  try {
    return { sent: true, ...(await adapter.send(credentials, message, signal, transport)) };
  } catch (error) {
    const retryable = error instanceof MessengerError && error.kind === "retryable";
    const refused = error instanceof MessengerError && error.kind === "configuration";

    return {
      sent: false,
      uncertain: !retryable && !refused,
      refused,
      ...(refused && { refusalCode: error.code }),
      ...(retryable && { retryAfterMs: error.retryAfterMs ?? 5000 }),
    };
  }
}

/** One leased incoming connection and its serial outgoing queue. */
export class MessengerAccountSession {
  readonly #names?: SlackDisplayNames;
  readonly discordPresence?: DiscordPresence;
  readonly abort = new AbortController();
  readonly signature: string;
  readonly #task: Promise<void>;
  readonly #adapter: MessengerAdapter;
  readonly #credentials: MessengerCredentials;
  #connected = false;
  #recover = true;
  #sending: Promise<void> | undefined;
  failed = false;

  constructor(
    private readonly runtime: Pick<MessengerRuntime, "owner" | "run" | "enabled" | "now">,
    private readonly host: Pick<MessengerHost, "transport" | "log" | "readAttachment" | "joinDiscord">,
    readonly account: MessengerAccount,
    readonly lease: AccountLease,
    credentials: MessengerCredentials,
  ) {
    if (account.provider === "slack")
      this.#names = new SlackDisplayNames(credentials.botToken, this.abort.signal, host.transport, (event) =>
        runtime.run((s) => s.saveSlackNames(runtime.owner, lease, event, runtime.now())),
      );

    if (account.provider === "discord")
      this.discordPresence = new DiscordPresence(account.externalId.slice("discord:".length));
    this.signature = credentialKey(credentials);
    this.#adapter = messengerAdapter(account.provider);
    this.#credentials = credentials;
    this.#task = this.#connectWithRetry(credentials).catch(async () => {
      if (!this.abort.signal.aborted) {
        this.failed = true;
        await this.status("needs_reconnect").catch((cause: unknown) => {
          if (!this.abort.signal.aborted)
            backgroundFailure("Could not record the messenger reconnect requirement", this.host.log)(cause);
        });
      }
    });
  }

  status(value: string): Promise<void> {
    return this.runtime.run((s) => s.setAccountStatus(this.runtime.owner, this.lease, value));
  }

  async #connectWithRetry(credentials: MessengerCredentials): Promise<void> {
    while (!this.abort.signal.aborted) {
      try {
        if (!(await this.runtime.enabled())) return;
        await this.#connect(credentials);

        return;
      } catch (error) {
        if (this.abort.signal.aborted) return;

        if (!(error instanceof MessengerError) || error.kind !== "retryable") throw error;
        await this.status("retrying");
        await delay(error.retryAfterMs ?? 5000, undefined, { signal: this.abort.signal });
      }
    }
  }

  async #connect(credentials: MessengerCredentials): Promise<void> {
    await this.status("connecting");
    const { log, transport, joinDiscord } = this.host;
    const presence = this.discordPresence;
    const identity = await this.#adapter.validate(credentials, this.abort.signal, transport);

    if (identity.externalId !== this.account.externalId) throw new Error("Messenger identity changed");
    this.abort.signal.throwIfAborted();
    this.#connected = true;
    const prefix = `messengers: ${this.account.provider} account_id=${this.account.id}`;

    await this.#adapter.run(
      {
        ...(presence && { discordPresence: presence }),
        ...(presence &&
          joinDiscord && {
            onDiscordJoin: (input) => joinDiscord(this.account.id, presence, input),
          }),
        accountId: this.account.id,
        credentials,
        botUserId: identity.botUserId,
        ...(transport && { transport }),
        ...(log && { log: (message: string) => log(`${prefix} ${message}`) }),
        onEvent: async (event) => {
          const outcomes = await this.runtime.run((s) =>
            s.ingest(this.runtime.owner, event, this.lease, this.runtime.now()),
          );

          if (outcomes.some((outcome) => outcome === "buffered")) this.#names?.record(event);

          return outcomes;
        },
        onStatus: (status) => this.status(status),
      },
      this.abort.signal,
    );
  }

  pump(checkOutbox = true): void {
    // A previous lease may have left a send in flight even when no pending reply is due.
    // Retry that first check after connection or storage failures.
    if (
      (!checkOutbox && !this.#recover) ||
      !this.#connected ||
      this.#sending ||
      this.abort.signal.aborted ||
      this.failed
    )
      return;
    this.#sending = this.#send()
      .catch((cause: unknown) => {
        if (!this.abort.signal.aborted)
          backgroundFailure("Could not process the messenger outbox", this.host.log)(cause);
      })
      .finally(() => {
        this.#sending = undefined;
      });
  }

  async #send(): Promise<void> {
    for (let count = 0; count < SENDS_PER_PUMP && !this.abort.signal.aborted; count++) {
      const [row] = await this.runtime.run((s) => s.outbound(this.runtime.owner, this.lease, this.runtime.now()));
      this.#recover = false;

      if (!row) return;
      await this.#deliver(row);
    }
  }

  async #deliver(row: OutboundMessage): Promise<void> {
    // File bytes are read before the send is admitted, so no row locks are held during the read.
    // A file read failure refuses the message before it is sent.
    const message = await this.#withFiles(row).catch(() => undefined);

    if (!message) {
      await this.runtime.run((s) =>
        s.settleOutbound(this.runtime.owner, this.lease, row.id, { sent: false, refused: true }, this.runtime.now()),
      );

      return;
    }

    const delivery = this.abort.signal.aborted
      ? undefined
      : await this.runtime.run((s) =>
          s.sendClaimed(this.runtime.owner, this.lease, message.id, this.runtime.now(), () =>
            sendReply(this.#adapter, this.#credentials, message, this.abort.signal, this.host.transport),
          ),
        );

    const result = delivery ? await delivery.completion : { sent: false, retryAfterMs: 1000 };
    await this.runtime.run((s) =>
      s.settleOutbound(this.runtime.owner, this.lease, message.id, result, this.runtime.now()),
    );
  }

  async #withFiles(message: OutboundMessage): Promise<OutboundMessage> {
    const rows = await this.runtime.run((s) => s.outboundFiles(this.runtime.owner, message.id));

    if (!rows.length) return message;

    const files = await Promise.all(
      rows.map(async (file) => {
        const data = await this.host.readAttachment(file.sha256);

        return { name: file.name, mimeType: file.mime_type, data };
      }),
    );

    return { ...message, files };
  }

  async close(): Promise<void> {
    this.abort.abort();
    await this.#task;
    await this.#sending;
    await this.#names?.close();
    await this.runtime.run((s) => s.releaseAccount(this.runtime.owner, this.lease));
  }
}
