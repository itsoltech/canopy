import { finishScope } from "#lib/server/bot-finish-scope.ts";
import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  reply: messageReply(ui.BotFinishPolicySchema),
  noStore: true,
  call: (domains, { params }) => domains.bots.getBotFinishPolicy({ scope: finishScope(params) }),
});

export const PATCH: RequestHandler = rpcRoute({
  body: messageBody(ui.UpdateBotFinishPolicyRequestSchema),
  reply: messageReply(ui.BotFinishPolicySchema),
  noStore: true,
  call: (domains, { params, body }) =>
    domains.bots.updateBotFinishPolicy({ mode: body.mode, scope: finishScope(params) }),
});
