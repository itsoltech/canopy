import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { isEntityId } from "@canopy/domain/computers";
import { error, json } from "@sveltejs/kit";
import { Schema } from "effect";
import { readBody } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const reset = Schema.Struct({ token: Schema.optionalKey(Schema.String) });

export const POST: RequestHandler = async ({ params, request }) => {
  const { threadId } = params;

  if (!isEntityId(threadId) || threadId.includes("~")) error(400, "Choose a local thread.");

  const { token } = await readBody(request, reset, "Invalid browser reset request.");
  const input = create(ui.ResetThreadBrowserRequestSchema, { threadId, token: token ?? "" });
  const result = await call((api) => api.resetThreadBrowser(input, { signal: request.signal, timeoutMs: 35_000 }));

  return json(encode(ui.ResetThreadBrowserResponseSchema, result), {
    headers: { "cache-control": "private, no-store, no-transform" },
  });
};
