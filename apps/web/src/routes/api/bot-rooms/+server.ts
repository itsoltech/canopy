import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  reply: messageReply(ui.ListBotRoomsResponseSchema),
  noStore: true,
  call: (domains, { url }) =>
    domains.bots.listBotRooms({
      projectId: url.searchParams.get("projectId") ?? undefined,
      includeArchived: ["1", "true"].includes(url.searchParams.get("includeArchived") ?? ""),
    }),
});

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.CreateBotRoomRequestSchema),
  reply: messageReply(ui.BotRoomViewSchema),
  noStore: true,
  call: (domains, { body }) => domains.bots.createBotRoom(body),
});
