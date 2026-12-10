import { rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  call: (domains, { params }) =>
    domains.connectors.deleteConnectorAccount({ accountId: params.accountId }, { timeoutMs: 50_000 }),
});
