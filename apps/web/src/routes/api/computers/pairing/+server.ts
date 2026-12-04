import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.CreateComputerPairingRequestSchema),
  reply: messageReply(ui.ComputerPairingSchema),
  noStore: true,
  call: (domains, { body }) => domains.computers.createComputerPairing(body),
});
