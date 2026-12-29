import { rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

/** Cancels an active process watchdog of a thread (stops owned command process if any). */
export const POST: RequestHandler = rpcRoute({
  call: (domains, { params }) =>
    domains.threads.cancelWatchdog({ threadId: params.threadId, watchdogId: params.watchdogId }, { timeoutMs: 20_000 }),
});
