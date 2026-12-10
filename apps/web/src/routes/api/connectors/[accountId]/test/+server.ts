import { connectors } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  reply: messageReply(connectors.TestConnectorResponseSchema),
  call: (domains, { params }) =>
    domains.connectors.testConnector({ accountId: params.accountId }, { timeoutMs: 30_000 }),
});
