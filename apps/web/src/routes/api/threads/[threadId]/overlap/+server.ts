import { ThreadOverlapSnapshotSchema } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  reply: messageReply(ThreadOverlapSnapshotSchema),
  noStore: true,
  call: (domains, { params, request }) =>
    domains.threads.getThreadOverlap({ threadId: params.threadId }, { signal: request.signal, timeoutMs: 18_000 }),
});
