import { create, toBinary } from "@bufbuild/protobuf";
import { ThreadOverlapSnapshotSchema, type ThreadOverlapMatch } from "@canopy/contracts";
import { THREAD_OVERLAP_CAPABILITY } from "@canopy/domain/release/protocol";
import {
  OVERLAP_BYTES,
  OVERLAP_DEADLINE_MS,
  OVERLAP_PATHS,
  OVERLAP_PEERS,
  overlapPath,
} from "@canopy/domain/thread-overlap";
import { Code, ConnectError } from "@connectrpc/connect";
import { overlapPlacements, type OverlapPlacement } from "../store/thread-overlap.ts";
import type { WorktreeHost } from "./ports.ts";

const directory = (placement: OverlapPlacement) => ({ threadId: placement.id, cwd: placement.cwd });

function unchanged(before: OverlapPlacement, current: OverlapPlacement | undefined) {
  return (
    current &&
    before.id === current.id &&
    before.worker_id === current.worker_id &&
    before.workspace_id === current.workspace_id &&
    before.worktree_id === current.worktree_id &&
    before.cwd === current.cwd &&
    before.branch === current.branch &&
    before.detached_commit === current.detached_commit
  );
}

function validMatch(match: ThreadOverlapMatch) {
  return (
    (match.sharedDirectory || match.paths.length > 0) &&
    match.paths.length <= OVERLAP_PATHS &&
    match.paths.every(overlapPath) &&
    new Set(match.paths).size === match.paths.length &&
    (!match.bothEdited.length ||
      (match.sharedDirectory &&
        match.bothEdited.length <= match.paths.length &&
        match.bothEdited.every((index) => index < match.paths.length) &&
        new Set(match.bothEdited).size === match.bothEdited.length))
  );
}

export async function threadOverlap(host: WorktreeHost, threadId: string, signal: AbortSignal) {
  const placements = () => host.actions.run(overlapPlacements(host.userId, threadId));
  const { target, peers, incomplete } = await placements();

  if (!target) throw new ConnectError("Open an active project thread to compare changes.", Code.NotFound);
  const connection = host.connection(target.worker_id);

  if (!connection?.isOpen) throw new ConnectError("Reconnect this computer to compare changes.", Code.Unavailable);

  if (!connection.hello.capabilities.includes(THREAD_OVERLAP_CAPABILITY))
    throw new ConnectError("Update this computer to compare changes.", Code.Unimplemented);

  if (!peers.length) return create(ThreadOverlapSnapshotSchema);

  const expiresAtMs = BigInt(Date.now() + OVERLAP_DEADLINE_MS);

  const { threadOverlap: result } = await host.workerQuery(
    target.worker_id,
    { case: "checkThreadOverlap", value: { target: directory(target), peers: peers.map(directory), expiresAtMs } },
    OVERLAP_DEADLINE_MS + 2000,
    { signal, requiredCapability: THREAD_OVERLAP_CAPABILITY },
  );

  if (
    !result ||
    result.matches.length > OVERLAP_PEERS ||
    toBinary(ThreadOverlapSnapshotSchema, result).length > OVERLAP_BYTES ||
    new Set(result.matches.map((entry) => entry.threadId)).size !== result.matches.length ||
    !result.matches.every(validMatch)
  )
    throw new ConnectError("Could not compare thread changes.", Code.DataLoss);

  // The read never holds a transaction open across the worker link. Recheck both sides and its connection.
  const current = await placements();

  if (!unchanged(target, current.target) || !connection.isOpen || host.connection(target.worker_id) !== connection)
    throw new ConnectError("The thread moved or disconnected. Refresh to compare changes.", Code.Aborted);

  const snapshot = create(ThreadOverlapSnapshotSchema, {
    incomplete: incomplete || current.incomplete || result.incomplete,
    noCommonBase: result.noCommonBase,
  });

  for (const match of result.matches) {
    const peer = peers.find((entry) => entry.id === match.threadId);

    if (!peer) throw new ConnectError("Could not compare thread changes.", Code.DataLoss);

    if (
      unchanged(
        peer,
        current.peers.find((entry) => entry.id === peer.id),
      )
    )
      snapshot.matches.push(match);
    else snapshot.incomplete = true;
  }

  return snapshot;
}
