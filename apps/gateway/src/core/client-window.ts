import { runDatabase } from "../database-runner.ts";
import type { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { clientWindowSnapshot, renewWindowLeases } from "../computers/range-client-window.ts";
import { rangeResult } from "../computers/range-effects.ts";
import type { RangeSourceStore } from "../computers/range-source.ts";

/** Validate the cached checkpoint and renew issued hashes under the same fence
 * as fresh publications. The cache does not shorten a client's content lease.
 */
export async function renewClientWindow(store: RangeSourceStore, snapshot: ui.ThreadSnapshot) {
  const cursor = snapshot.syncCursor;

  if (!cursor) return false;

  return runDatabase(store.runtime, renewWindowLeases(store, snapshot, cursor));
}

/** The window and sequence checkpoint share the source commit barrier. */
export async function readClientWindow(store: RangeSourceStore, input: ui.WatchThreadRequest) {
  return runDatabase(store.runtime, Effect.exit(clientWindowSnapshot(store, input))).then(rangeResult);
}
