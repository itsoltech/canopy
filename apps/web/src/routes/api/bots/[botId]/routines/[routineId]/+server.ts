import { bots } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = rpcRoute({
  body: messageBody(bots.SetBotRoutineEnabledRequestSchema),
  reply: messageReply(bots.BotRoutineResponseSchema),
  call: (domains, { params, body }) =>
    domains.bots.setBotRoutineEnabled({ ...body, botId: params.botId, routineId: params.routineId }),
});

export const DELETE: RequestHandler = rpcRoute({
  call: (domains, { params }) => domains.bots.deleteBotRoutine({ botId: params.botId, routineId: params.routineId }),
});
