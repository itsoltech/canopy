import { finishScope } from "#lib/server/bot-finish-scope.ts";
import { ui } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  reply: messageReply(ui.ListBotFinishFindingsResponseSchema),
  noStore: true,
  call: (domains, { params }) => domains.bots.listBotFinishFindings({ scope: finishScope(params) }),
});
