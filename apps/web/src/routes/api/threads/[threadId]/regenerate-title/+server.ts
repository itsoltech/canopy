import { rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  call: (domains, { params }) => domains.threads.regenerateTitle({ threadId: params.threadId }),
});
