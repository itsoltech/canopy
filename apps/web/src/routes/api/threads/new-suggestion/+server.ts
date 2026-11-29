import { error, json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { isEntityId } from "@canopy/domain/computers";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, request, setHeaders }) => {
  setHeaders({ "Cache-Control": "no-store" });
  const workspaceId = url.searchParams.get("workspaceId") ?? "";

  if (!isEntityId(workspaceId)) error(400, "Choose a workspace.");

  try {
    const result = await call((api) =>
      api.getNewThreadSuggestion({ workspaceId }, { signal: request.signal, timeoutMs: 15_000 }),
    );

    return json(encode(ui.GetNewThreadSuggestionResponseSchema, result));
  } catch (cause) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    throw cause;
  }
};
