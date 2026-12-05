import { error } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  body: {
    read: async ({ url }) => {
      const cursor = url.searchParams.get("beforeSequence");
      const limit = url.searchParams.get("limit");

      if (cursor !== null && (!/^\d{1,20}$/.test(cursor) || BigInt(cursor) > 0xffffffffffffffffn))
        error(400, "Invalid room history cursor.");

      if (limit !== null && (!/^\d{1,10}$/.test(limit) || Number(limit) > 0xffffffff))
        error(400, "Invalid room page size.");

      return {
        ...(cursor !== null && { beforeSequence: BigInt(cursor) }),
        ...(limit !== null && { limit: Number(limit) }),
      };
    },
  },
  reply: messageReply(ui.BotRoomViewSchema),
  noStore: true,
  call: (domains, { params, body }) => domains.bots.getBotRoom({ roomId: params.id, ...body }),
});

export const PATCH: RequestHandler = rpcRoute({
  body: messageBody(ui.UpdateBotRoomRequestSchema),
  reply: messageReply(ui.BotRoomViewSchema),
  noStore: true,
  call: (domains, { params, body }) => domains.bots.updateBotRoom({ ...body, roomId: params.id }),
});
