import { ui } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  reply: messageReply(ui.ListProviderInstancesResponseSchema),
  call: (domains, { params }) => domains.bots.getBotProviderInstances({ botId: params.botId }),
});
