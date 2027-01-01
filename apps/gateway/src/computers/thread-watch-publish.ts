import { create, type Message } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError } from "@connectrpc/connect";
import { linkedMessage, type RemoteServe } from "./remote.ts";
import type { LinkedComputers } from "./runtime.ts";
import { watchTiming } from "./watch-liveness.ts";
import { threadWatchRevisions } from "../thread-watch-revisions.ts";
import { coalesceDeltas } from "@canopy/domain/coalesce";
import { threadUpdateBytes } from "../thread-update-bytes.ts";

function checkpoint(update: ui.ThreadUpdate) {
  if (update.change.case === "snapshot") return update.change.value.cursor;

  if (update.change.case === "delta") return update.change.value.snapshot?.cursor;

  return undefined;
}

/** The local and linked revision probe is independent of Hub fan-out and HTTP/2 pongs. */
export async function* publishThreadWatch(
  computers: LinkedComputers,
  serve: RemoteServe,
  request: ui.WatchThreadRequest,
  signal: AbortSignal,
  peer: string,
  coalesce = false,
): AsyncGenerator<Message> {
  const output = new AsyncChannel<ui.ThreadUpdate>({
    maxItems: 256,
    maxBytes: 64 * 1024 * 1024,
    overflow: () => new ConnectError("Linked thread watch fell behind", Code.DataLoss),
  });

  const stopped = new AbortController();
  const combined = AbortSignal.any([signal, stopped.signal]);
  let unsubscribe: (() => void) | undefined;

  const close = () => {
    unsubscribe?.();
    output.close();
  };

  combined.addEventListener("abort", close, { once: true });
  console.debug("Linked thread watch subscribed", {
    peer,
    threadId: request.threadId,
    side: "home",
    resuming: Boolean(request.cursor || request.mirrorCursor),
  });

  const reading = (async () => {
    try {
      for await (const update of serve(ui.GatewayService.method.watchThread, request, combined, peer)) {
        if (combined.aborted) break;
        const typed = linkedMessage(ui.ThreadUpdateSchema, update);

        const cursor = checkpoint(typed);

        if (cursor && !unsubscribe)
          unsubscribe = threadWatchRevisions(computers.store.runtime, computers.store.owner).subscribe(
            {
              thread: request.threadId,
              cursor,
              send: (watchCursor) => {
                if (!combined.aborted) output.push(create(ui.ThreadUpdateSchema, { watchCursor }));
              },
              fail: (error) => {
                unsubscribe?.();
                output.close(error);
              },
            },
            watchTiming(computers).heartbeatMs,
          );

        if (!output.push(typed, threadUpdateBytes(typed).length)) break;
      }

      output.close();
    } catch (error) {
      if (!combined.aborted)
        console.warn("Linked thread watch failed", {
          peer,
          threadId: request.threadId,
          side: "home",
          code: ConnectError.from(error).code,
        });

      output.close(error);
    }
  })();

  try {
    if (combined.aborted) close();

    if (coalesce) yield* coalesceDeltas(output, { windowMs: 40, sequenceRanges: true });
    else yield* output;
  } finally {
    unsubscribe?.();
    stopped.abort();
    combined.removeEventListener("abort", close);
    await reading;
    console.debug("Linked thread watch ended", { peer, threadId: request.threadId, side: "home" });
  }
}
