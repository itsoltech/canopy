import { bots } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const reply = messageReply(bots.GetBotResponseSchema);

export const POST: RequestHandler = rpcRoute({
  reply,
  call: (domains, { params }) => domains.bots.archiveBot({ botId: params.botId }),
});

export const DELETE: RequestHandler = rpcRoute({
  reply,
  call: (domains, { params }) => domains.bots.unarchiveBot({ botId: params.botId }),
});
