import { bots } from "@canopy/contracts";
import { messageBody, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = rpcRoute({
  body: messageBody(bots.SetBotMessageReactionRequestSchema),
  call: (domains, { params, body }) =>
    domains.bots.setBotMessageReaction({ ...body, botId: params.botId, messageId: params.messageId }),
});
