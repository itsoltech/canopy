import { Schema } from "effect";
import { rpcRoute, schemaBody } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: schemaBody(Schema.Struct({})),
  call: (domains, { params }) => domains.threads.interruptThread({ threadId: params.threadId }),
});
