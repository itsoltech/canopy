import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const reply = messageReply(bots.GetBotResponseSchema);

export const GET: RequestHandler = rpcRoute({
  reply,
  call: (domains, { params }) => domains.bots.getBot({ botId: params.botId }),
});

export const DELETE: RequestHandler = rpcRoute({
  invalidates: ["ListBots", "ListBots:archived"],
  call: (domains, { params }) => domains.bots.deleteBot({ botId: params.botId }),
});

export const PUT: RequestHandler = rpcRoute({
  body: messageBody(bots.UpdateBotRequestSchema),
  reply,
  call: (domains, { params, body }) => domains.bots.updateBot({ ...body, botId: params.botId }),
});
