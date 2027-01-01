import { clone, create, equals, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

export const OVERVIEW_QUEUE_BYTES = 8 * 1024 * 1024;
const MAX_PENDING_ITEMS = 64;
const MAX_DELTA_BYTES = 1024 * 1024;

/** The gateway follows a linked snapshot with the same rows for older clients, in this order. */
function* legacyRows(snapshot: ui.LinkedComputerSnapshot): Generator<ui.OverviewUpdate, undefined> {
  for (const value of snapshot.overview?.workers ?? [])
    yield create(ui.OverviewUpdateSchema, { change: { case: "worker", value } });

  for (const value of snapshot.overview?.projects ?? [])
    yield create(ui.OverviewUpdateSchema, { change: { case: "project", value } });

  for (const value of snapshot.threads) yield create(ui.OverviewUpdateSchema, { change: { case: "thread", value } });
}

/** One WatchOverview epoch. Only the local snapshot can establish the baseline for pending changes. */
export class BffOverviewBuffer {
  #pending: ui.OverviewUpdate[] = [];
  #bytes = 0;
  #deltaBytes = 0;
  #legacy: Generator<ui.OverviewUpdate, undefined> | undefined;
  #expected: ui.OverviewUpdate | undefined;

  /** True when the update can be applied immediately. */
  accept(update: ui.OverviewUpdate, hasSnapshot: boolean): boolean {
    const kind = update.change.case;

    // A changed row, even with the same ID, is a real update. Never match across an intervening event.
    if (this.#expected && equals(ui.OverviewUpdateSchema, this.#expected, update)) {
      this.#expected = this.#legacy?.next().value;

      return false;
    }

    this.#legacy = undefined;
    this.#expected = undefined;

    if (kind === "mobileRoutes") return false;

    const bytes = toBinary(ui.OverviewUpdateSchema, update).length;
    const snapshot = kind === "mobileSnapshot" || kind === "computerSnapshot";
    const limit = snapshot ? OVERVIEW_QUEUE_BYTES : MAX_DELTA_BYTES;

    if (bytes > limit) {
      console.warn("BFF overview update too large", { kind, bytes, limit });
      throw new Error("BFF overview update is too large");
    }

    const immediate = hasSnapshot || kind === "mobileSnapshot";
    const value = immediate ? update : this.#buffer(update, bytes, snapshot);

    if (value.change.case === "computerSnapshot") {
      this.#legacy = legacyRows(value.change.value);
      this.#expected = this.#legacy.next().value;
    }

    return immediate;
  }

  #buffer(update: ui.OverviewUpdate, bytes: number, snapshot: boolean): ui.OverviewUpdate {
    this.#bytes += bytes;

    if (!snapshot) this.#deltaBytes += bytes;

    if (
      this.#pending.length >= MAX_PENDING_ITEMS ||
      this.#bytes > OVERVIEW_QUEUE_BYTES ||
      this.#deltaBytes > MAX_DELTA_BYTES
    ) {
      console.warn("BFF overview snapshot buffer overflow", {
        kind: update.change.case,
        items: this.#pending.length + 1,
        bytes: this.#bytes,
        deltaBytes: this.#deltaBytes,
      });
      throw new Error("BFF overview snapshot buffer overflow");
    }

    const value = clone(ui.OverviewUpdateSchema, update);
    this.#pending.push(value);

    return value;
  }

  take(): ui.OverviewUpdate[] {
    const updates = this.#pending;
    this.#pending = [];
    this.#bytes = 0;
    this.#deltaBytes = 0;

    return updates;
  }
}
