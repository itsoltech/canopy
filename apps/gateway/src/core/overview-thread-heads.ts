import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { isEntityId, splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import type { GatewayCore } from "./core.ts";
import { coreState } from "./core-context.ts";
import { threadHeadRows } from "../store/thread-heads.ts";

/** Bounded scalar reads only. A mirror advertises its committed, visible checkpoint. */
export async function overviewThreadHeads(core: GatewayCore, ids: readonly string[]) {
  if (ids.length > 32 || ids.some((id) => !isEntityId(id)))
    throw new ConnectError("At most 32 thread IDs are allowed", Code.InvalidArgument);
  const requested = [...new Set(ids)].map((key) => ({ key, ...splitId(key) }));
  const { runtime, userId } = core[coreState].options;

  const rows = await runDatabase(runtime, threadHeadRows(userId, requested));

  return create(ui.ThreadHeadsSchema, {
    heads: rows.map((row) => ({ threadId: row.key, epoch: row.epoch, appliedSeq: BigInt(row.seq) })),
  });
}

const headsSignature = (heads: ui.ThreadHeads) =>
  heads.heads.map((head) => `${head.threadId}:${head.epoch}:${head.appliedSeq}`).join(",");

/**
 * WatchThreadHeads: the current heads at once, then the same 2 s bounded probe as WatchOverview. A client changes
 * its set by opening a new one of these streams; its overview stream and snapshot stay untouched.
 */
export async function* watchThreadHeads(
  core: GatewayCore,
  ids: readonly string[],
  signal: AbortSignal,
): AsyncGenerator<ui.ThreadHeads> {
  let previous: string | undefined;

  while (!signal.aborted) {
    const heads = await overviewThreadHeads(core, ids);

    if (signal.aborted) return;
    const signature = headsSignature(heads);

    if (signature !== previous) {
      previous = signature;
      yield heads;
    }

    if (signal.aborted) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };

      // An empty set has nothing to probe: it stays open until the client replaces it.
      const timer = ids.length ? setTimeout(done, 2000) : undefined;
      signal.addEventListener("abort", done, { once: true });
    });
  }
}

/** Exactly one bounded probe per overview stream; unchanged heads send no payload. */
export function followOverviewHeads(
  core: GatewayCore,
  ids: readonly string[],
  signal: AbortSignal,
  send: (update: ui.OverviewUpdate) => void,
  fail: (cause: unknown) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previous = "";
  let closed = false;

  const poll = async () => {
    try {
      const heads = await overviewThreadHeads(core, ids);
      const signature = headsSignature(heads);

      if (closed || signal.aborted) return;

      if (signature !== previous) {
        previous = signature;
        send(create(ui.OverviewUpdateSchema, { change: { case: "threadHeads", value: heads } }));
      }

      timer = setTimeout(() => void poll(), 2000);
    } catch (cause) {
      if (!closed && !signal.aborted) fail(cause);
    }
  };

  if (ids.length) void detachDatabaseScope(() => poll());

  return () => {
    closed = true;
    clearTimeout(timer);
  };
}
