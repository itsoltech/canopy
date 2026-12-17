import { bots } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  noStore: true,
  reply: messageReply(bots.ListBotDelegatedThreadsResponseSchema),
  call: (domains, { params }, signal) => domains.bots.listBotDelegatedThreads({ botId: params.botId }, { signal }),
});
