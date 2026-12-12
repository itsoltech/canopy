import { create, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { AsyncChannel } from "@canopy/transport";
import { BffOverview } from "./bff-overview.ts";
import { BffReads, type BffReadProjection } from "./bff-reads.ts";
import { BffWarming } from "./bff-warming.ts";
import { ModuleListSession } from "./module-list-session.ts";
import type { Client } from "@connectrpc/connect";

export type BffEvent =
  | { kind: "subscription"; id: string }
  | { kind: "overview"; update: ui.OverviewUpdate; revision: number }
  | { kind: "read-model"; projection: BffReadProjection };

interface Lease {
  ids: readonly string[];
  active: string;
  readonly select: (ids: readonly string[]) => void;
}

/** A single authenticated owner and gateway target: never shared across connection generations. */
export class BffSession {
  readonly overview: BffOverview;
  readonly reads: BffReads;
  readonly warming: BffWarming;
  readonly moduleLists = new ModuleListSession();
  /** Renderer streams by an unguessable id, sent only on that stream: it alone can change its selection. */
  readonly #leases = new Map<string, Lease>();
  readonly #stop: () => void;
  readonly #streams = new Set<AsyncChannel<BffEvent>>();
  readonly #lifetime = new AbortController();
  #snapshotRevision: number | undefined;

  constructor(readonly api: Client<typeof ui.GatewayService>) {
    this.overview = new BffOverview(api);
    this.reads = new BffReads((id) => this.overview.currentThread(id)?.nodeId);
    this.warming = new BffWarming(api, (id, update) => this.threadChanged(id, update));
    this.#stop = this.overview.listen((update) => {
      const generation = this.warming.generation;
      this.warming.apply(update);

      if (update.change.case === "mobileSnapshot") {
        const reset = this.#snapshotRevision !== this.overview.revision || generation !== this.warming.generation;
        this.#snapshotRevision = this.overview.revision;
        this.reads.apply(update, reset);
      } else this.reads.apply(update);
    });
  }

  threadChanged(id: string, update: ui.ThreadUpdate) {
    const change = update.change;

    const notices =
      change.case === "batch"
        ? change.value.records.flatMap((record) => (record.value.case === "notice" ? [record.value.value.notice] : []))
        : change.case === "event" && change.value.event?.body.case === "notice"
          ? [change.value.event.body.value]
          : [];

    if (
      notices.some(
        (notice) => notice && ["connectors_baseline", "connectors_applied", "connectors_failed"].includes(notice.code),
      )
    )
      this.reads.invalidate(`GetThreadPanel:${id}`);
  }

  #select() {
    if (this.#lifetime.signal.aborted) return;
    const leases = [...this.#leases.values()];
    const active = new Set(leases.flatMap((lease) => (lease.active ? [lease.active] : [])));
    const ids = [...new Set(leases.flatMap((lease) => lease.ids))].filter((id) => !active.has(id)).slice(0, 32);
    this.warming.select(ids);
    const heads = this.overview.currentHeads();

    if (heads) this.warming.warmer.heads(heads.heads);
  }

  /**
   * The renderer's thread selection changed: update its lease, warming and heads on the open stream, without a
   * reconnect or snapshot. False when the stream is gone; its replacement opens with the current selection.
   */
  select(subscription: string, ids: readonly string[], active: string): boolean {
    const lease = this.#leases.get(subscription);

    if (!lease || this.#lifetime.signal.aborted) return false;
    const selected = ids.slice(0, 32);
    const navigated = lease.active !== active;
    lease.ids = selected;
    lease.active = active;
    lease.select(selected);
    this.#select();

    if (navigated) this.warming.warmer.yieldToNavigation();

    return true;
  }

  async *subscribe(ids: readonly string[], active: string, signal: AbortSignal): AsyncGenerator<BffEvent> {
    if (this.#lifetime.signal.aborted || this.#leases.size >= 32)
      throw new ConnectError("Read model subscriptions unavailable", Code.ResourceExhausted);

    const channel = new AsyncChannel<BffEvent>({
      maxItems: 256,
      maxBytes: 8 * 1024 * 1024,
      overflow: () => new Error("Read model stream fell behind"),
    });

    const abort = new AbortController();

    const stop = () => {
      abort.abort();
      channel.close();
    };

    const lease = crypto.randomUUID();
    const overview = this.overview.subscribe(ids.slice(0, 32), abort.signal);
    this.#streams.add(channel);
    this.#leases.set(lease, { ids: ids.slice(0, 32), active, select: overview.select });
    channel.push({ kind: "subscription", id: lease }, lease.length);
    this.#select();
    this.warming.warmer.yieldToNavigation();
    signal.addEventListener("abort", stop, { once: true });

    const receive = (projection: BffReadProjection) => {
      if (!channel.push({ kind: "read-model", projection }, Buffer.byteLength(JSON.stringify(projection))))
        abort.abort();
    };

    // A snapshot and the read cache each have an independent byte budget. Pull the initial
    // projections from the cache after the snapshot, without pinning evicted private data.
    const replay: WeakRef<BffReadProjection>[] = [];
    let unlisten: (() => void) | undefined;

    const pump = (async () => {
      try {
        for await (const update of overview) {
          if (
            !channel.push(
              { kind: "overview", update, revision: this.overview.revision },
              toBinary(ui.OverviewUpdateSchema, update).length,
            )
          )
            break;

          if (update.change.case === "mobileSnapshot")
            unlisten ??= this.reads.listen(receive, (frame) => replay.push(new WeakRef(frame)));
        }

        channel.close();
      } catch (cause) {
        channel.close(cause);
      }
    })();

    try {
      if (signal.aborted) stop();

      for await (const frame of channel) {
        if (this.#lifetime.signal.aborted || signal.aborted) break;
        yield frame;

        if (frame.kind !== "overview" || frame.update.change.case !== "mobileSnapshot") continue;

        for (const reference of replay) {
          if (this.#lifetime.signal.aborted || signal.aborted || abort.signal.aborted) break;
          const projection = reference.deref();

          if (projection && this.reads.current(projection)) yield { kind: "read-model", projection };
        }

        replay.length = 0;
      }
    } finally {
      stop();
      unlisten?.();
      signal.removeEventListener("abort", stop);
      this.#streams.delete(channel);
      this.#leases.delete(lease);
      this.#select();
      await pump;
    }
  }

  close() {
    if (this.#lifetime.signal.aborted) return;
    this.#lifetime.abort();

    for (const channel of this.#streams) channel.close();
    this.#leases.clear();
    this.#stop();
    this.moduleLists.close();
    this.reads.close();
    this.warming.close();
    this.overview.close();
  }

  async thread(id: string, signal: AbortSignal) {
    this.warming.warmer.yieldToNavigation();
    const thread = this.overview.currentThread(id);

    return thread
      ? create(ui.GetThreadResponseSchema, { thread })
      : this.api.getThread({ threadId: id }, { signal: AbortSignal.any([signal, this.#lifetime.signal]) });
  }
}
