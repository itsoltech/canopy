import { ui } from "@canopy/contracts";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError } from "@connectrpc/connect";

type Update = ui.OverviewUpdate | ui.ThreadUpdate;

export type ThreadSource = "github" | "threadsChanged";

const maxItems = 256;

const kinds = new Set(
  [...ui.OverviewUpdateSchema.fields, ...ui.ThreadUpdateSchema.fields].flatMap((f) => (f.oneof ? [f.localName] : [])),
);

function category(update: Update, source?: ThreadSource) {
  const kind = update.change.case;

  if (kind === "thread" && (source === "github" || source === "threadsChanged")) return source;

  return kind && kinds.has(kind) ? kind : "other";
}

/** Share one rate limit across all subscriptions and reconnects of the same kind. */
export function watchOverflow(stream: "WatchOverview" | "WatchThread", log?: (message: string) => void) {
  let next = 0;
  let suppressed = 0;

  return (
    queuedItems: number,
    queuedBytes: number,
    incomingBytes: number,
    trigger: string,
    recent: readonly string[],
  ) => {
    if (!log) return;
    const now = performance.now();

    if (now < next) {
      suppressed++;

      return;
    }

    next = now + 60_000;
    const counts = new Map<string, number>();

    for (const kind of recent) counts.set(kind, (counts.get(kind) ?? 0) + 1);

    try {
      log(
        JSON.stringify({
          event: "watch_queue_overflow",
          stream,
          queuedItems,
          queuedBytes,
          incomingBytes,
          trigger,
          recent: Object.fromEntries(counts),
          suppressed,
        }),
      );
    } catch {
      // A broken log sink must not stop delivery to other subscribers.
    }

    suppressed = 0;
  };
}

/** Also covers per-subscriber pushes (thread heads) that bypass Hub fan-out. */
export class WatchChannel<T extends Update> extends AsyncChannel<T> {
  readonly #recent: string[] = [];
  #published = 0;

  constructor(
    private readonly report: ReturnType<typeof watchOverflow>,
    compact?: NonNullable<AsyncChannel<T>["limits"]>["compact"],
  ) {
    super({
      maxItems,
      maxBytes: 8 * 1024 * 1024,
      overflow: () => new ConnectError("Stream fell behind; resume from its checkpoint", Code.DataLoss),
      ...(compact && { compact }),
    });
  }

  override push(update: T, bytes = 1, source?: ThreadSource) {
    if (this.closed) return false;
    // On overflow AsyncChannel clears the queue before returning false.
    const items = this.queuedItems;
    const queuedBytes = this.queuedBytes;
    const kind = category(update, source);

    if (!items) this.#published = 0;

    if (!super.push(update, bytes)) {
      this.report(items, queuedBytes, bytes, kind, this.#recent.slice(0, this.#published));

      return false;
    }

    // Publication history only. Draining and compaction can remove frames from the queue.
    this.#recent[this.#published++ % maxItems] = kind;

    return true;
  }
}
