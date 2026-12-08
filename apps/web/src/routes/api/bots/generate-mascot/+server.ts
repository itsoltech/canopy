import { bots } from "@canopy/contracts";
import { mascotGenerationTimeoutMs } from "@canopy/domain/bot-mascot";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(bots.GenerateBotMascotRequestSchema),
  reply: messageReply(bots.GenerateBotMascotResponseSchema),
  noStore: true,
  call: (domains, { body, request }) =>
    domains.bots.generateBotMascot(body, { signal: request.signal, timeoutMs: mascotGenerationTimeoutMs }),
});
