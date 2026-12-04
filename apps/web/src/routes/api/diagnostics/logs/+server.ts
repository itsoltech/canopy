import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.CollectDiagnosticsLogsRequestSchema),
  reply: messageReply(ui.DiagnosticsLogsJobSchema),
  noStore: true,
  call: (domains, { body }) => domains.diagnostics.collectDiagnosticsLogs(body),
});
