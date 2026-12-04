import { ui } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

/** Stage 8 of docs/linked-computers.md: moves of this computer's threads and bots to a linked computer. */
const moves = messageReply(ui.MovesSnapshotSchema);

export const GET: RequestHandler = rpcRoute({
  reply: moves,
  noStore: true,
  call: (domains, { url }) => domains.computers.getMoves({ batchId: url.searchParams.get("batch") ?? "" }),
});

/** The preview of a move: what moves, what has to be done again, and what blocks it. */
export const PUT: RequestHandler = rpcRoute({
  body: messageBody(ui.MovePreviewRequestSchema),
  reply: messageReply(ui.MovePreviewSchema),
  noStore: true,
  call: (domains, { body }) => domains.computers.previewMove(body, { timeoutMs: 30_000 }),
});

export const POST: RequestHandler = rpcRoute({
  body: messageBody(ui.StartMoveRequestSchema),
  reply: moves,
  noStore: true,
  call: (domains, { body }) => domains.computers.startMove(body, { timeoutMs: 30_000 }),
});
