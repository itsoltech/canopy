import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(bots.SendBotMessageRequestSchema),
  reply: messageReply(bots.SendBotMessageResponseSchema),
  call: (domains, { params, body }) => domains.bots.sendBotMessage({ ...body, botId: params.botId }),
});
