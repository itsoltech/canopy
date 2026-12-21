import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  // The body is checked, but the bot comes from the path.
  body: messageBody(bots.InterruptBotRequestSchema),
  reply: messageReply(bots.InterruptBotResponseSchema),
  call: (domains, { params, body }) =>
    domains.bots.interruptBot({ botId: params.botId, expectedTurnId: body.expectedTurnId }),
});
