import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = rpcRoute({
  body: messageBody(bots.SetBotTriggerEnabledRequestSchema),
  reply: messageReply(bots.BotTriggerResponseSchema),
  call: (domains, { params, body }) =>
    domains.bots.setBotTriggerEnabled({ ...body, botId: params.botId, triggerId: params.triggerId }),
});

export const DELETE: RequestHandler = rpcRoute({
  call: (domains, { params }) => domains.bots.deleteBotTrigger({ botId: params.botId, triggerId: params.triggerId }),
});
