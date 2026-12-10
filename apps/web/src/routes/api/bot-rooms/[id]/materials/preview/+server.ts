import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.PreviewBotRoomMaterialRequestSchema),
  reply: messageReply(ui.BotRoomMaterialPreviewSchema),
  noStore: true,
  call: (domains, { params, body }) => domains.bots.previewBotRoomMaterial({ ...body, roomId: params.id }),
});
