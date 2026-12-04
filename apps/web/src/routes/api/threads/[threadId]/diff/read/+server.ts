import { Schema } from "effect";
import { ThreadDiffPageSchema } from "@canopy/contracts";
import { messageReply, rpcRoute, schemaBody } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const Target = Schema.Struct({
  snapshotId: Schema.String.check(Schema.isMaxLength(64)),
  path: Schema.String.check(Schema.isMaxLength(4096)),
  offset: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(0xffffffff)),
  limit: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(200)),
});

export const POST: RequestHandler = rpcRoute({
  body: schemaBody(Target),
  reply: messageReply(ThreadDiffPageSchema),
  call: (domains, { params, body, request }) =>
    domains.threads.readThreadDiff(
      { threadId: params.threadId, ...body },
      { signal: request.signal, timeoutMs: 10_000 },
    ),
});
