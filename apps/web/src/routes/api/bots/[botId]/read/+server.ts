import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(bots.MarkBotReadRequestSchema),
  reply: messageReply(bots.GetBotResponseSchema),
  call: (domains, { params, body }) => domains.bots.markBotRead({ ...body, botId: params.botId }),
});
