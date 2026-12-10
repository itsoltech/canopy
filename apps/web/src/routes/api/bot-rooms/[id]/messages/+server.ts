import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.PostBotRoomMessageRequestSchema),
  reply: messageReply(ui.BotRoomViewSchema),
  noStore: true,
  call: (domains, { params, body }) => domains.bots.postBotRoomMessage({ ...body, roomId: params.id }),
});
