import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const reply = messageReply(ui.DiagnosticsGrantsSchema);

export const GET: RequestHandler = rpcRoute({
  reply,
  noStore: true,
  call: (domains) => domains.diagnostics.getDiagnosticsGrants({}),
});

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.DiagnosticsGrantRequestSchema),
  reply,
  noStore: true,
  call: (domains, { body }) => domains.diagnostics.setDiagnosticsGrant(body),
});
