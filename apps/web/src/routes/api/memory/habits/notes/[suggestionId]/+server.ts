import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ params, request }) => {
  const body = await readMessage(request, ui.ResolveMemoryNoteSuggestionRequestSchema);
  body.suggestionId = params.suggestionId;
  await call((api) => api.resolveMemoryNoteSuggestion(body));

  return new Response(null, { status: 204 });
};
