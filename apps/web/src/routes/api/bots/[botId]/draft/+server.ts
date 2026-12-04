import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const reply = messageReply(bots.BotComposerDraftSchema);

export const GET: RequestHandler = rpcRoute({
  reply,
  call: (domains, { params }) => domains.bots.getBotDraft({ botId: params.botId }),
});

export const PUT: RequestHandler = rpcRoute({
  body: messageBody(bots.SaveBotDraftRequestSchema),
  reply,
  call: (domains, { params, body }) => domains.bots.saveBotDraft({ ...body, botId: params.botId }),
});
