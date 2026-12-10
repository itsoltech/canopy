import { connectors } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  reply: messageReply(connectors.ConnectorAccountResponseSchema),
  call: (domains, { params }) =>
    domains.connectors.disconnectConnector({ accountId: params.accountId }, { timeoutMs: 50_000 }),
});
