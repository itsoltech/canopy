import { bots } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  reply: messageReply(bots.ListBotApprovalRulesResponseSchema),
  call: (domains, { params }) => domains.bots.listBotApprovalRules({ botId: params.botId }),
});
