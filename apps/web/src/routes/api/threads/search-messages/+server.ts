import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.SearchProjectMessagesRequestSchema),
  call: (domains, { body }, signal) => domains.threads.searchProjectMessages(body, { signal }),
  reply: messageReply(ui.SearchProjectMessagesResponseSchema),
  noStore: true,
});
