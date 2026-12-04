import { rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const DELETE: RequestHandler = rpcRoute({
  call: (domains, { params }) => domains.bots.cancelBotReminder({ botId: params.botId, reminderId: params.reminderId }),
});
