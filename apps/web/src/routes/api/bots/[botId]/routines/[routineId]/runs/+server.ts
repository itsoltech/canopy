import { bots } from "@canopy/contracts";
import { messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = rpcRoute({
  noStore: true,
  reply: messageReply(bots.ListBotRoutineRunsResponseSchema),
  call: (domains, { params, url }, signal) =>
    domains.bots.listBotRoutineRuns(
      { botId: params.botId, routineId: params.routineId, before: url.searchParams.get("before") ?? "" },
      { signal },
    ),
});
