import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import { ownerModuleEnabled } from "../store/module-access.ts";
import type { Effect } from "effect";
import type { MessengerHost } from "./ports.ts";
import { analyzeSlackChannel } from "./channel-context-analysis.ts";
import { MessengerStore } from "./store.ts";
import { credentialKey, MessengerAccountSession } from "./account-session.ts";
import type { AccountLease, MessengerAccount, MessengerCredentials, SteerInput } from "./types.ts";

/** Socket reception and durable buffers run independently of model inference. */
export class MessengerRuntime {
  readonly #host: MessengerHost;
  readonly #accounts = new Map<string, MessengerAccountSession>();
  readonly #steers = new Set<Promise<void>>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> | undefined;
  #analysis: Promise<void> | undefined;
  #analyzeAt = 0;
  #refreshAt = 0;
  #stopped = true;
  #configured = false;

  constructor(host: MessengerHost) {
    this.#host = host;
  }

  get owner() {
    return this.#host.userId;
  }

  discordPresence(accountId: string) {
    return this.#accounts.get(accountId)?.discordPresence;
  }

  openAccountSession(account: MessengerAccount, lease: AccountLease, credentials: MessengerCredentials) {
    return new MessengerAccountSession(this, this.#host, account, lease, credentials);
  }

  run<A, E>(use: (store: MessengerStore["Service"]) => Effect.Effect<A, E>): Promise<A> {
    return runDatabase(this.#host.runtime, MessengerStore.use(use));
  }

  enabled(): Promise<boolean> {
    return runDatabase(this.#host.runtime, ownerModuleEnabled(this.owner, "bots"));
  }

  now(): Date {
    return this.#host.now();
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#timer = setInterval(() => this.wake(false), 250);
    this.#timer.unref();
    this.wake();
  }

  wake(refresh = true): void {
    if (refresh) this.#refreshAt = 0;

    if (this.#stopped || this.#running) return;

    if (!this.#configured && !refresh && this.now().getTime() < this.#refreshAt) return;
    this.#running = detachDatabaseScope(() => this.tick())
      .catch(() => {
        this.#host.log?.("messengers: queue processing will retry");
      })
      .finally(() => {
        this.#running = undefined;
      });
  }

  async tick(): Promise<void> {
    if (this.#stopped) return;
    const now = this.now();
    const refresh = now.getTime() >= this.#refreshAt;

    if (refresh) {
      this.#refreshAt = now.getTime() + 5000;
      await this.#refresh();
    }

    if (this.#stopped || !this.#configured) return;
    const { steers, outbound, queued } = await this.run((s) => s.dispatchBatch(this.owner, now));

    for (const input of steers) {
      const task = this.#steer(input)
        .catch(() => {
          // A lost response is not evidence that a harness missed the input. Terminal reconciliation
          // retains unconfirmed text for a follow-up, without replaying this transient command.
          this.#host.log?.("messengers: live update delivery is unconfirmed");
        })
        .finally(() => {
          this.#steers.delete(task);
        });

      this.#steers.add(task);
    }

    // Reconcile abandoned sends on lease refresh. Between refreshes a single indexed
    // query above covers all accounts, even if a different gateway queued a reply.
    for (const [id, session] of this.#accounts) session.pump(refresh || outbound.has(id));
    this.#analyze(now);

    if (queued) await this.#host.wakeBots();
  }

  #analyze(now: Date): void {
    if (this.#analysis || now.getTime() < this.#analyzeAt || this.#host.draining()) return;
    this.#analyzeAt = now.getTime() + 5000;
    this.#analysis = analyzeSlackChannel(this.#host)
      .catch(() => this.#host.log?.("messengers: channel analysis will retry"))
      .finally(() => {
        this.#analysis = undefined;
      });
  }

  async #refresh(): Promise<void> {
    const accounts = (await this.enabled()) ? await this.run((s) => s.accounts(this.owner)) : [];

    const enabled = new Map(
      accounts
        .filter((a) => a.enabled && !["needs_authorization", "needs_reconnect"].includes(a.status))
        .map((a) => [a.id, a]),
    );

    this.#configured = enabled.size > 0;

    for (const [id, session] of this.#accounts) {
      const account = enabled.get(id);
      const credentials = account ? await this.#credentials(id) : undefined;
      const renewed = account && (await this.run((s) => s.renewAccount(this.owner, session.lease, this.now())));

      if (!credentials || credentialKey(credentials) !== session.signature || !renewed) {
        this.#accounts.delete(id);
        await session.close();
      }
    }

    for (const account of enabled.values()) {
      if (this.#accounts.has(account.id) || this.#stopped) continue;
      const credentials = await this.#credentials(account.id);

      if (!credentials) continue;
      const lease = await this.run((s) => s.claimAccount(this.owner, account.id, this.#host.instanceId, this.now()));

      if (!lease) continue;
      this.#accounts.set(account.id, this.openAccountSession(account, lease, credentials));
    }
  }

  async #credentials(id: string) {
    try {
      return await this.run((s) => s.credentials(this.owner, id, this.#host.transport));
    } catch {
      // One revoked or unavailable connection must not block reception for other accounts.
      this.#host.log?.("messengers: account credentials unavailable");

      return undefined;
    }
  }

  async #steer(input: SteerInput): Promise<void> {
    const accepted = await this.#host.deliverBotSteer({
      botId: input.botId,
      turnId: input.turnId,
      inputId: input.id,
      text: input.text,
    });

    if (!accepted) await this.run((s) => s.settleSteer(this.owner, input.id, false));
  }

  async stop(): Promise<void> {
    this.#stopped = true;

    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
    await Promise.allSettled([...this.#accounts.values()].map((session) => session.close()));
    this.#accounts.clear();
    await Promise.allSettled(this.#steers);
    await this.#analysis;
  }
}
