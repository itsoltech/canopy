import { coreBackgroundFailure } from "./core-broadcast.ts";
import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import { create, equals } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import {
  BOT_CHANGES,
  BOT_CLOCK,
  botCards,
  CONNECTOR_REVISION,
  configRevision,
  feedRows,
  proxyRevision,
  type FeedQuery,
  type FeedRow,
} from "../store/owner-feeds.ts";
import { delegatedThreadCounts, type DelegatedThreadCounts } from "./bot-delegated-threads.ts";
import { executingBotIds, listBotSummaries } from "./bot-execution.ts";
import { memoryReviewFingerprint } from "../memory/reflection-review.ts";

/** Domains an overview stream of this gateway pushes completely (`OverviewUpdate.feeds`). */
export const OWNER_FEEDS = ["bots", "connectors", "proxies", "updates"] as const;

/** Feeds that include linked computers: pushed only while every reachable one pushes them too. */
export const LINKED_FEEDS: readonly string[] = ["bots", "updates"];

/** Merges a burst of update center changes (a download reports often) into one notice. */
const UPDATES_MS = 250;

/** How often the feed compares cheap revisions while a client watches (ms). Mutations here nudge it at once. */
export const FEED_CHECK_MS = 2000;
const NUDGE_MS = 100;
const HABIT_REVIEW_CHECK_MS = 30_000;

/**
 * Pushes bot summaries and connector/proxy invalidations to overview subscribers (docs/ui-api.md,
 * "Współdzielone odczyty"). While anyone watches, one cheap revision query per domain runs every 2 s for this
 * owner, so changes from the scheduler, agents, OAuth refreshes, configuration sync and other gateway
 * instances are seen too; mutations on this gateway nudge it at once. Only changed bots are read and sent.
 */
export class OwnerFeeds {
  #watchers = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;
  #again = false;
  #full = false;
  #clock: { epoch: string; revision: string } | undefined;
  #cards = new Map<string, string>();
  #executing: ReadonlySet<string> = new Set();
  #delegated: ReadonlyMap<string, DelegatedThreadCounts> = new Map();
  #views = new Map<string, bots.Bot>();
  #connectors: string | undefined;
  #proxies: string | undefined;
  #config: string | undefined;
  #habitWatchers = 0;
  #habitReviews: string | undefined;
  #habitReviewsDueAt = 0;
  #updates: ReturnType<typeof setTimeout> | undefined;
  #checks = 0;

  constructor(
    private readonly core: GatewayCore,
    private readonly intervalMs = FEED_CHECK_MS,
  ) {}

  /** Completed feed check cycles (used to await baseline/idle checks deterministically). */
  get checks(): number {
    return this.#checks;
  }

  /** A subscriber started; returns its release. The feed runs while at least one watches. */
  attach(watchMemoryHabits: boolean): () => void {
    this.#watchers++;

    if (watchMemoryHabits) this.#habitWatchers++;

    if (this.#watchers === 1 || (watchMemoryHabits && this.#habitWatchers === 1)) this.#schedule(0);
    let released = false;

    return () => {
      if (released) return;
      released = true;
      this.#watchers--;

      if (watchMemoryHabits && --this.#habitWatchers === 0) {
        this.#habitReviews = undefined;
        this.#habitReviewsDueAt = 0;
      }

      if (this.#watchers > 0) return;
      clearTimeout(this.#timer);
      this.#timer = undefined;
      // A later subscriber starts from a fresh baseline: nothing missed meanwhile is replayed.
      this.#clock = undefined;
      this.#cards.clear();
      this.#executing = new Set();
      this.#delegated = new Map();
      this.#views.clear();
      this.#connectors = undefined;
      this.#proxies = undefined;
      this.#config = undefined;
    };
  }

  /** The update center changed: one `updates_changed` per burst, only while someone watches. */
  updatesChanged(): void {
    if (!this.#watchers || this.#updates) return;
    this.#updates = setTimeout(() => {
      this.#updates = undefined;

      if (this.#watchers) this.#publish({ case: "updatesChanged", value: true });
    }, UPDATES_MS);
  }

  /** Something changed here: compare now. `full` also compares every bot (connector grants, moves). */
  nudge(full = false): void {
    this.#full ||= full;

    if (this.#watchers) this.#schedule(NUDGE_MS);
  }

  /** A reflection result or a review committed here. Other writers and evidence expiry are checked periodically. */
  habitsChanged(): void {
    if (!this.#habitWatchers) return;

    this.#habitReviewsDueAt = 0;
    this.nudge();
  }

  #schedule(delay: number): void {
    if (this.#running) {
      this.#again = true;

      return;
    }

    clearTimeout(this.#timer);
    this.#timer = detachDatabaseScope(() => setTimeout(() => void this.#run(), delay));
  }

  async #run(): Promise<void> {
    this.#timer = undefined;

    if (!this.#watchers) return;
    this.#running = this.#check().catch(coreBackgroundFailure(this.core, "Could not refresh owner overview feeds"));
    await this.#running;
    this.#running = undefined;
    this.#checks++;

    if (!this.#watchers) return;
    const again = this.#again;
    this.#again = false;
    this.#schedule(again ? NUDGE_MS : this.intervalMs);
  }

  #query(text: FeedQuery, ...params: string[]): Promise<readonly FeedRow[]> {
    const { runtime, userId } = this.core[coreState].options;

    return runDatabase(runtime, feedRows(userId, text, ...params));
  }

  #publish(change: ui.OverviewUpdate["change"]): void {
    this.core.hub.publishOverview(create(ui.OverviewUpdateSchema, { change }));
  }

  async #check(): Promise<void> {
    const full = this.#full;
    this.#full = false;

    const { runtime, userId } = this.core[coreState].options;

    const [clock, cards, executing, delegated, connectors, proxies, config] = await Promise.all([
      this.#query(BOT_CLOCK),
      runDatabase(runtime, botCards(userId)),
      executingBotIds(this.core),
      delegatedThreadCounts(this.core),
      this.#query(CONNECTOR_REVISION),
      this.#query(proxyRevision),
      this.#query(configRevision),
      this.#checkHabitReviews().catch(coreBackgroundFailure(this.core, "Could not refresh habit review notifications")),
    ]);

    await this.#compareBots(
      { epoch: clock[0]?.id ?? "", revision: clock[0]?.revision ?? "0" },
      new Map(cards.map((row) => [row.id ?? "", row.revision])),
      executing,
      delegated,
      full,
    );
    const connector = connectors[0]?.revision ?? "";
    const proxy = proxies[0]?.revision ?? "";

    if (this.#connectors !== undefined && this.#connectors !== connector)
      this.#publish({ case: "connectorsChanged", value: true });

    if (this.#proxies !== undefined && this.#proxies !== proxy) this.#publish({ case: "proxiesChanged", value: true });
    this.#connectors = connector;
    this.#proxies = proxy;
    const configuration = config[0]?.revision ?? "";

    if (this.#config !== undefined && this.#config !== configuration)
      this.#publish({ case: "linkedReadCompleted", value: "GetComputers" });
    this.#config = configuration;
  }

  async #checkHabitReviews(): Promise<void> {
    const now = performance.now();

    if (!this.#habitWatchers || now < this.#habitReviewsDueAt) return;
    this.#habitReviewsDueAt = now + HABIT_REVIEW_CHECK_MS;
    const { runtime, userId } = this.core[coreState].options;

    const reviews = await runDatabase(runtime, memoryReviewFingerprint(userId));

    if (!this.#habitWatchers || this.#habitReviews === reviews) return;
    this.#habitReviews = reviews;
    this.#publish({ case: "memoryHabitsChanged", value: true });
  }

  /** Bots named by the journal, or whose waiting cards, execution or delegated threads changed. */
  async #changed(
    clock: { epoch: string; revision: string },
    cards: Map<string, string>,
    executing: ReadonlySet<string>,
    delegated: ReadonlyMap<string, DelegatedThreadCounts>,
  ): Promise<Set<string>> {
    const previous = this.#clock!;
    const ids = new Set<string>();

    if (clock.revision !== previous.revision)
      for (const row of await this.#query(BOT_CHANGES, previous.revision, clock.revision)) ids.add(row.id ?? "");

    for (const id of new Set([...cards.keys(), ...this.#cards.keys()]))
      if (cards.get(id) !== this.#cards.get(id)) ids.add(id);

    for (const id of new Set([...executing, ...this.#executing]))
      if (executing.has(id) !== this.#executing.has(id)) ids.add(id);

    for (const id of new Set([...delegated.keys(), ...this.#delegated.keys()])) {
      const before = this.#delegated.get(id);
      const after = delegated.get(id);

      if (before?.working !== after?.working || before?.finished !== after?.finished) ids.add(id);
    }

    return ids;
  }

  async #compareBots(
    clock: { epoch: string; revision: string },
    cards: Map<string, string>,
    executing: ReadonlySet<string>,
    delegated: ReadonlyMap<string, DelegatedThreadCounts>,
    full: boolean,
  ) {
    // Start the feed with authoritative summaries, including a false value if a client read just before a finish.
    const reset = clock.epoch !== this.#clock?.epoch;
    const changed = reset ? new Set<string>() : await this.#changed(clock, cards, executing, delegated);

    if (reset || full || changed.size) await this.#publishBots(reset, full, changed, executing, delegated);
    this.#clock = clock;
    this.#cards = cards;
    this.#executing = executing;
    this.#delegated = delegated;
  }

  async #publishBots(
    reset: boolean,
    full: boolean,
    changed: Set<string>,
    executing: ReadonlySet<string>,
    delegated: ReadonlyMap<string, DelegatedThreadCounts>,
  ) {
    const list = await listBotSummaries(this.core, true, executing, delegated);
    const listed = new Set(list.map((bot) => bot.id));

    for (const bot of list) {
      if (!reset && !full && !changed.has(bot.id)) continue;
      const before = this.#views.get(bot.id);

      // Conversation and tool writes advance the journal even when the ListBots summary stays the same.
      // Older web clients also apply conversation replies to their list. Those replies omit pendingApproval.
      const restoreCard = changed.has(bot.id) && !!bot.pendingApproval;

      if (!reset && !restoreCard && before && equals(bots.BotSchema, before, bot)) continue;
      this.#views.set(bot.id, bot);
      this.#publish({ case: "bot", value: bot });
    }

    for (const id of new Set([...changed, ...this.#views.keys()]))
      if (!listed.has(id)) {
        this.#views.delete(id);
        this.#publish({ case: "botRemoved", value: id });
      }
  }
}
