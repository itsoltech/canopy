import { ui } from "@canopy/contracts";
import { create, toBinary } from "@bufbuild/protobuf";
import { WatchChannel, watchOverflow, type ThreadSource } from "./watch-channel.ts";
import { threadUpdateBytes } from "../thread-update-bytes.ts";
import { compactOverview } from "./overview-queue.ts";
import { PreviewSources } from "./preview-sources.ts";

/**
 * In-process fan-out of live changes to UI subscribers. One gateway process serves each database,
 * so committed changes reach every subscriber from here (docs/durability.md, 4.3).
 */
export class Hub {
  readonly previewSources = new PreviewSources((thread, id) => {
    this.publishThread(
      thread,
      create(ui.ThreadUpdateSchema, { change: { case: "automationActivityReset", value: id } }),
    );
  });
  constructor(
    readonly defer?: (action: () => void) => boolean,
    readonly observe?: (metric: number, value: number) => void,
    log?: (message: string) => void,
  ) {
    this.#threadOverflow = watchOverflow("WatchThread", log);
    this.#overviewOverflow = watchOverflow("WatchOverview", log);
  }
  readonly #threadOverflow;
  readonly #overviewOverflow;
  readonly #threads = new Map<string, Set<WatchChannel<ui.ThreadUpdate>>>();
  readonly #threadObservers = new Map<string, Set<(update: ui.ThreadUpdate) => void>>();
  readonly #overview = new Set<WatchChannel<ui.OverviewUpdate>>();
  #peakItems = 0;
  #peakBytes = 0;
  #publications = 0;
  #attempts = 0;
  #overflows = 0;
  #peakRecipients = 0;
  #lastRecipients = 0;

  snapshot() {
    this.observe?.(31, this.#publications);
    this.observe?.(32, this.#attempts);
    this.observe?.(36, this.#overflows);

    if (this.#attempts) {
      this.observe?.(33, this.#peakRecipients);
      this.observe?.(33, this.#lastRecipients);
    }

    this.#publications = 0;
    this.#attempts = 0;
    this.#overflows = 0;
    this.#peakRecipients = 0;
    let watches = 0;
    let items = 0;
    let bytes = 0;

    for (const channels of this.#threads.values()) {
      watches += channels.size;

      for (const channel of channels) {
        items = Math.max(items, channel.queuedItems);
        bytes = Math.max(bytes, channel.queuedBytes);
      }
    }

    for (const channel of this.#overview) {
      items = Math.max(items, channel.queuedItems);
      bytes = Math.max(bytes, channel.queuedBytes);
    }

    const result = {
      threads: watches,
      overview: this.#overview.size,
      items,
      bytes,
      peakItems: Math.max(items, this.#peakItems),
      peakBytes: Math.max(bytes, this.#peakBytes),
    };

    this.#peakItems = items;
    this.#peakBytes = bytes;

    return result;
  }

  #publish<A extends ui.ThreadUpdate | ui.OverviewUpdate>(
    channels: Set<WatchChannel<A>>,
    update: A,
    bytes: number,
    source?: ThreadSource,
  ) {
    this.#attempts += channels.size;
    this.#lastRecipients = channels.size;
    this.#peakRecipients = Math.max(this.#peakRecipients, channels.size);

    for (const channel of channels) {
      const closed = channel.closed;

      if (!channel.push(update, bytes, source)) {
        channels.delete(channel);

        if (!closed) this.#overflows++;
      }

      this.#peakItems = Math.max(this.#peakItems, channel.queuedItems);
      this.#peakBytes = Math.max(this.#peakBytes, channel.queuedBytes);
    }
  }

  /** Sequence readers only need invalidation and controls, without a transcript queue or serialization. */
  observeThread(threadId: string, notify: (update: ui.ThreadUpdate) => void) {
    const observers = this.#threadObservers.get(threadId) ?? new Set();
    observers.add(notify);
    this.#threadObservers.set(threadId, observers);

    return () => {
      observers.delete(notify);

      if (!observers.size && this.#threadObservers.get(threadId) === observers) this.#threadObservers.delete(threadId);
    };
  }

  subscribeThread(threadId: string) {
    const channel = new WatchChannel<ui.ThreadUpdate>(this.#threadOverflow);
    const set = this.#threads.get(threadId) ?? new Set();
    set.add(channel);
    this.#threads.set(threadId, set);

    return {
      updates: channel,
      close: () => {
        channel.close();

        // Abort and generator cleanup can both close this subscription. An old set must never
        // remove the replacement set created by a reconnect between those two calls.
        set.delete(channel);

        if (set.size === 0 && this.#threads.get(threadId) === set) this.#threads.delete(threadId);
      },
    };
  }

  subscribeOverview() {
    const channel = new WatchChannel<ui.OverviewUpdate>(this.#overviewOverflow, compactOverview);
    this.#overview.add(channel);

    return {
      updates: channel,
      close: () => {
        channel.close();
        this.#overview.delete(channel);
      },
    };
  }

  publishThread(threadId: string, update: ui.ThreadUpdate, source?: ThreadSource): void {
    if (this.defer?.(() => this.publishThread(threadId, update, source))) return;
    this.previewSources.update(threadId, update.change);
    this.#publications++;

    for (const notify of this.#threadObservers.get(threadId) ?? []) notify(update);
    const channels = this.#threads.get(threadId);

    if (!channels?.size) return;
    const bytes = threadUpdateBytes(update).length;

    this.#publish(channels, update, bytes, source);

    if (!channels.size) this.#threads.delete(threadId);
  }

  publishOverview(update: ui.OverviewUpdate, source?: ThreadSource): void {
    if (this.defer?.(() => this.publishOverview(update, source))) return;
    this.#publications++;

    if (!this.#overview.size) return;
    const bytes = toBinary(ui.OverviewUpdateSchema, update).length;

    this.#publish(this.#overview, update, bytes, source);
  }
}
