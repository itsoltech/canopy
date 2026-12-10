import { ThreadDiffSnapshotSchema } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  reply: messageReply(ThreadDiffSnapshotSchema),
  call: (domains, { params, request }) =>
    domains.threads.listThreadDiff({ threadId: params.threadId }, { signal: request.signal, timeoutMs: 40_000 }),
});
