import { rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

/** Opens the thread's directory in the file manager of its worker's computer. */
export const POST: RequestHandler = rpcRoute({
  call: (domains, { params }) =>
    domains.threads.revealThreadDirectory({ threadId: params.threadId }, { timeoutMs: 25_000 }),
});
