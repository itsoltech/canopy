import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = rpcRoute({
  body: messageBody(ui.ConfigNoticeOperationSchema),
  reply: messageReply(ui.ComputersSnapshotSchema),
  noStore: true,
  call: (domains, { body }) => domains.computers.manageConfigNotice(body),
});
