import type { RangeSourceStore } from "./range-source.ts";
import { create } from "@bufbuild/protobuf";
import { computerLink as link, ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { linkedMessage, methodNamed, type RemoteServe } from "./remote.ts";
import { safeOverview } from "./mirror-projection.ts";
import type { PublicationFailureRow } from "./range-publication-failure.ts";
import { lastUsedAgentKey } from "./last-used-agent.ts";

export type RangeOverviewClock = { revision: string; epoch: string; lastUsedChoice?: string };

export type RangeThreadHead = PublicationFailureRow & {
  id: string;
  epoch: string | null;
  head: string | null;
  floor: string | null;
  version: string | null;
};

export function rangeThreadHeads(store: RangeSourceStore) {
  return store.query<RangeThreadHead>(
    `SELECT t.id,c.epoch,CAST(c.head_seq AS TEXT) AS head,CAST(c.replay_floor_seq AS TEXT) AS floor,CAST(c.change_version AS TEXT) AS version,
      f.signature AS failure_signature,f.payload AS failure_payload,f.attempts AS failure_attempts,
      CAST(f.retry_at AS TEXT) AS failure_next,CAST(f.failed_at AS TEXT) AS failure_at
    FROM threads t LEFT JOIN thread_replication_clock c ON c.thread_id=t.id
    LEFT JOIN thread_publication_failures f ON f.thread_id=t.id
    WHERE t.owner_user_id=$1 AND t.deleted_at IS NULL ORDER BY t.id`,
    [store.owner],
    "mirrors.read",
  );
}

export async function rangeOverviewUpdate(serve: RemoteServe, signal: AbortSignal) {
  for await (const message of serve(methodNamed("GetOverview")!, create(ui.GetOverviewRequestSchema), signal))
    return create(link.MirrorUpdateSchema, {
      overview: safeOverview(linkedMessage(ui.GetOverviewResponseSchema, message)),
    });
  throw new ConnectError("Missing computer overview", Code.Internal);
}

/** Transcript edits refresh picker metadata only when they change the latest own user choice. */
export async function rangeOverview(store: RangeSourceStore, previous?: RangeOverviewClock) {
  const clock = (
    await store.query<RangeOverviewClock>(
      "SELECT CAST(revision AS TEXT) AS revision,epoch FROM computer_thread_clock WHERE owner_user_id=$1",
      [store.owner],
      "mirrors.read",
    )
  )[0] ?? { revision: "0", epoch: "" };

  if (previous && clock.epoch === previous.epoch && clock.revision === previous.revision)
    return { clock: previous, changed: false };

  clock.lastUsedChoice = await lastUsedAgentKey(store);

  if (!previous || clock.epoch !== previous.epoch) return { clock, changed: true };

  const changes = (
    await store.query<{ count: string; metadata: boolean }>(
      `SELECT CAST(count(*) AS TEXT) AS count,(count(*) FILTER(WHERE thread_id IS NULL)>0) AS metadata
      FROM computer_thread_changes WHERE owner_user_id=$1 AND revision>$2 AND revision<=$3`,
      [store.owner, previous.revision, clock.revision],
      "mirrors.read",
    )
  )[0]!;

  // A retained range must be contiguous; otherwise refresh conservatively.
  return {
    clock,
    changed:
      Boolean(changes.metadata) ||
      clock.lastUsedChoice !== previous.lastUsedChoice ||
      BigInt(changes.count) !== BigInt(clock.revision) - BigInt(previous.revision),
  };
}
