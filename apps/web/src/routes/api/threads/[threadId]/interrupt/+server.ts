import { Schema } from "effect";
import { EntityId } from "#lib/server/body.ts";
import { rpcRoute, schemaBody } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: schemaBody(Schema.Struct({ expectedTurnId: Schema.optionalKey(EntityId) })),
  call: (domains, { params, body }) => domains.threads.interruptThread({ threadId: params.threadId, ...body }),
});
