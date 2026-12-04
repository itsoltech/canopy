import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const reply = messageReply(ui.ComputersSnapshotSchema);

export const GET: RequestHandler = rpcRoute({
  reply,
  noStore: true,
  call: (domains) => domains.computers.getComputers({}),
});

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.LinkComputerRequestSchema),
  reply,
  noStore: true,
  call: (domains, { body }) => domains.computers.linkComputer(body, { timeoutMs: 20_000 }),
});

export const PUT: RequestHandler = rpcRoute({
  body: messageBody(ui.ComputerOperationRequestSchema),
  reply,
  noStore: true,
  call: (domains, { body }) => domains.computers.manageComputer(body),
});
