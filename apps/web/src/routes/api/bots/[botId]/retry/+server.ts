import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  // The body is checked, but the bot comes from the path.
  body: messageBody(bots.RetryBotRequestSchema),
  reply: messageReply(bots.RetryBotResponseSchema),
  call: (domains, { params }) => domains.bots.retryBot({ botId: params.botId }),
});
