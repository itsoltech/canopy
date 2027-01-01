import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const listKeys = ["ListBots", "ListBots:archived"] as const;
const archived = (url: URL) => url.searchParams.get("archived") === "1";

export const GET: RequestHandler = rpcRoute({
  reply: messageReply(bots.ListBotsResponseSchema),
  read: ({ url }) => listKeys[archived(url) ? 1 : 0],
  call: (domains, { url }, signal) => domains.bots.listBots({ includeArchived: archived(url) }, { signal }),
});

export const POST: RequestHandler = rpcRoute({
  body: messageBody(bots.CreateBotRequestSchema),
  reply: messageReply(bots.GetBotResponseSchema),
  invalidates: listKeys,
  call: (domains, { body }) => domains.bots.createBot(body),
});
