import { Schema } from "effect";
import { ui } from "@canopy/contracts";
import { EntityId } from "#lib/server/body.ts";
import { messageReply, rpcRoute, schemaBody } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const Body = Schema.Struct({
  // The queued turns in their new order (docs/ui-api.md, "Kolejka").
  turnIds: Schema.Array(EntityId).check(Schema.isMaxLength(500)),
});

/** New order of the thread's queue; a turn that already started is a 409 with the reason. */
export const POST: RequestHandler = rpcRoute({
  body: schemaBody(Body),
  reply: messageReply(ui.ReorderQueuedTurnsResponseSchema),
  call: (domains, { params, body }) =>
    domains.threads.reorderQueuedTurns({ threadId: params.threadId, turnIds: [...body.turnIds] }),
});
