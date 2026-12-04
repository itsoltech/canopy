import { bots } from "@canopy/contracts";
import { botSummaryTimeoutMs } from "@canopy/domain/bot-chat";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(bots.SummarizeBotConversationRequestSchema),
  reply: messageReply(bots.SummarizeBotConversationResponseSchema),
  call: (domains, { params, body, request }) =>
    domains.bots.summarizeBotConversation(
      { ...body, botId: params.botId },
      { signal: request.signal, timeoutMs: botSummaryTimeoutMs },
    ),
});
