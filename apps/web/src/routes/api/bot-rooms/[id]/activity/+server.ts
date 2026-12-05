import { ui } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  reply: messageReply(ui.GetBotRoomActivityResponseSchema),
  noStore: true,
  call: (domains, { params }) => domains.bots.getBotRoomActivity({ roomId: params.id }),
});
