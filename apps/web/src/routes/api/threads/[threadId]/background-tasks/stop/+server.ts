import { Schema } from "effect";
import { rpcRoute, schemaBody } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const Body = Schema.Struct({ itemId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(400)) });

/** Stops a running background task (StopBackgroundTask); the live stream brings its end. */
export const POST: RequestHandler = rpcRoute({
  body: schemaBody(Body),
  call: (domains, { params, body }) =>
    domains.threads.stopBackgroundTask({ threadId: params.threadId, itemId: body.itemId }, { timeoutMs: 70_000 }),
});
