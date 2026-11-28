import { create, type DescMethod, type Message } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { splitId, THREAD_MIRROR, THREAD_MIRROR_DELTA, THREAD_RANGES } from "@canopy/domain/computers";
import { THREAD_PROVIDER_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { ConfigIds } from "./routed-config.ts";
import { applyThreadDelta } from "@canopy/domain/thread-mirror";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError } from "@connectrpc/connect";
import { linkedMessage } from "../computers/remote.ts";
import type { LinkedComputers } from "../computers/runtime.ts";
import { threadHistory } from "../core/thread-history.ts";
import { linkedArtifacts } from "../computers/mirror-artifacts.ts";
import { warmRangeMirror } from "../computers/range-warm.ts";

/** Background reads follow the local mirror checkpoint, including while the home is offline. */
export async function* warmMirrorFirst(
  computers: LinkedComputers,
  node: string,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
): AsyncGenerator<Message, boolean> {
  if (method.name !== "WatchThread") return false;
  const input = linkedMessage(ui.WatchThreadRequestSchema, request);
  input.mirrorCursor = "";

  if (!input.background) return false;

  if (!computers.capabilities(node).includes(THREAD_RANGES))
    throw new ConnectError("This computer does not support bounded cache warming", Code.Unimplemented);

  if (!input.sequence) throw new ConnectError("Background reads require sequence sync", Code.InvalidArgument);
  const updates = await warmRangeMirror(computers.mirror.store, node, input);

  if (!updates) return false;

  for (const update of updates) {
    if (signal.aborted) return true;
    yield update;
  }

  return true;
}

/** Older publishers omit the home's slug-to-global mapping. A live read translates the named instance at its home. */
async function needsHomeProfile(computers: LinkedComputers, node: string, thread: ui.Thread) {
  const core = computers.options.core;

  return Boolean(
    core &&
    thread.providerProfileId &&
    thread.providerProfileId !== "native" &&
    !computers.capabilities(node).includes(THREAD_PROVIDER_SWITCH_CAPABILITY) &&
    (await ConfigIds.carries(core, node)),
  );
}

/** Seed online reads locally; actions always continue to the owner-scoped home handlers. */
export async function* mirrorFirst(
  computers: LinkedComputers,
  nodeId: string,
  method: DescMethod,
  request: Message,
  send: (request: Message) => AsyncIterable<Message>,
): AsyncGenerator<Message, boolean> {
  if (method.name === "ListThreadArtifacts") {
    yield* linkedArtifacts(computers, nodeId, linkedMessage(ui.ListThreadArtifactsRequestSchema, request), send);

    return true;
  }

  if (
    !computers.reachable().includes(nodeId) ||
    !computers.capabilities(nodeId).includes(THREAD_MIRROR) ||
    (method.name !== "GetThread" && method.name !== "WatchThread")
  )
    return false;

  const threadId = splitId(
    method.name === "GetThread"
      ? linkedMessage(ui.GetThreadRequestSchema, request).threadId
      : linkedMessage(ui.WatchThreadRequestSchema, request).threadId,
  ).id;

  if (method.name === "GetThread") {
    const thread = await computers.mirror.thread(nodeId, threadId);

    // A preparation entry may already have acquired its worktree at the home.
    if (
      !thread ||
      (thread.preparationRequestId && thread.status === "creating") ||
      (await needsHomeProfile(computers, nodeId, thread))
    )
      return false;
    yield create(ui.GetThreadResponseSchema, { thread });

    return true;
  }

  const input = linkedMessage(ui.WatchThreadRequestSchema, request);

  if (input.sequence) return false;

  // A UI with its own base resumes directly at the home; a cold UI still gets the mirror first.
  if (input.incremental && input.cursor && !input.pageSize) return false;
  const held = await computers.mirror.read(nodeId, threadId, input.sequence ? { ...input, bounded: true } : undefined);
  const snapshot = held?.snapshot;

  if (!held || !snapshot?.thread || (await needsHomeProfile(computers, nodeId, snapshot.thread))) return false;

  // Phone history windows must be readable before a live-looking dead socket times out.
  // The home then sends a fresh window; its cursor cannot be resumed from the mirror's local seed.
  if (input.pageSize) {
    // An older/stale mirror cannot extend a window from a different authoritative history.
    if (input.historyVersion && input.historyVersion !== snapshot.historyVersion) return false;
    yield mirroredPage(snapshot, input, `offline:${held.cursor}`);

    yield* send(create(ui.WatchThreadRequestSchema, { ...input, cursor: "", mirrorCursor: "" }));

    return true;
  }

  yield create(ui.ThreadUpdateSchema, { syncing: true, change: { case: "snapshot", value: snapshot } });

  const outbound = create(ui.WatchThreadRequestSchema, {
    incremental: input.incremental,
    threadId: linkedMessage(ui.WatchThreadRequestSchema, request).threadId,
    mirrorCursor:
      computers.hello().capabilities.includes(THREAD_MIRROR_DELTA) &&
      computers.capabilities(nodeId).includes(THREAD_MIRROR_DELTA)
        ? held.cursor
        : "",
  });

  let initial = true;

  for await (const message of send(outbound)) {
    const update = linkedMessage(ui.ThreadUpdateSchema, message);

    if (update.change.case === "delta" && initial) {
      if (update.change.value.baseCursor !== held.cursor)
        throw new ConnectError("Thread mirror cursor mismatch", Code.DataLoss);
      yield create(ui.ThreadUpdateSchema, {
        change: { case: "snapshot", value: applyThreadDelta(snapshot, update.change.value) },
      });
    } else yield update;

    if (update.change.case) initial = false;
  }

  return true;
}

function mirroredPage(snapshot: ui.ThreadSnapshot, input: ui.WatchThreadRequest, cursor: string) {
  const cached = create(ui.ThreadSnapshotSchema, { ...snapshot, cursor });
  const value = input.sequence ? cached : threadHistory(cached, input);

  const unchanged =
    !input.sequence &&
    !!cursor &&
    input.incremental &&
    input.cursor === cursor &&
    !input.beforeTurnId &&
    !input.targetItemId &&
    !value.historyReset;

  return create(ui.ThreadUpdateSchema, {
    syncing: true,
    change: unchanged
      ? { case: "delta", value: { baseCursor: cursor, snapshot: { ...value, turns: [], items: [], notices: [] } } }
      : { case: "snapshot", value },
  });
}

/** Offline watches stay readable until presence changes and the client reconnects. */
export async function* offlineThread(
  computers: LinkedComputers,
  nodeId: string,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
): AsyncGenerator<Message, boolean> {
  if (method.name !== "GetThread" && method.name !== "WatchThread") return false;

  const threadId = splitId(
    method.name === "GetThread"
      ? linkedMessage(ui.GetThreadRequestSchema, request).threadId
      : linkedMessage(ui.WatchThreadRequestSchema, request).threadId,
  ).id;

  const input = method.name === "WatchThread" ? linkedMessage(ui.WatchThreadRequestSchema, request) : undefined;
  const held = await computers.mirror.read(nodeId, threadId, input?.sequence ? { ...input, bounded: true } : undefined);
  const snapshot = held?.snapshot;

  if (!snapshot?.thread && method.name === "GetThread")
    throw new ConnectError("This thread has not been synced yet. Connect its computer to read it.", Code.Unavailable);

  if (method.name === "GetThread") yield create(ui.GetThreadResponseSchema, { thread: snapshot?.thread });
  else {
    const changes = new AsyncChannel<void>();

    const unsubscribe = computers.subscribe((c) => {
      if (c.nodeId === nodeId) changes.close();
    });

    const abort = () => changes.close();
    signal.addEventListener("abort", abort, { once: true });

    try {
      const input = linkedMessage(ui.WatchThreadRequestSchema, request);
      const cursor = !input.sequence && input.pageSize && held ? `offline:${held.cursor}` : (snapshot?.cursor ?? "");

      const update = snapshot?.thread
        ? mirroredPage(snapshot, input, cursor)
        : create(ui.ThreadUpdateSchema, { syncing: true });

      const computer = await computers.computer(nodeId);
      update.syncStatus = create(ui.ThreadSyncStatusSchema, {
        reason: "computer_unreachable",
        computerName: computer?.displayName || computer?.name || "The other computer",
        retryable: true,
      });
      yield update;

      if (!signal.aborted && !computers.reachable().includes(nodeId))
        for await (const _ of changes) {
          /* closed by a change */
        }
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", abort);
    }
  }

  return true;
}
