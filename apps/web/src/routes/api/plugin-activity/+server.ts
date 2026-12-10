import { error, json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { bffTarget } from "@canopy/domain/bff-target";
import { call, clientPreferencesScope } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request, url }) => {
  const profile = request.headers.get("x-canopy-plugin-scope");
  const generation = bffTarget()?.generation;

  if (!profile || profile !== clientPreferencesScope()) error(409, "The gateway connection changed.");

  const query = url.searchParams;

  const snapshot = await call((api) =>
    api.getPluginActivity(
      {
        scope: query.get("scope") ?? "",
        threadId: query.get("threadId") ?? "",
        botId: query.get("botId") ?? "",
        projectId: query.get("projectId") ?? "",
        fields: query.getAll("field"),
      },
      { signal: request.signal, timeoutMs: 4500 },
    ),
  );

  if (generation !== bffTarget()?.generation || profile !== clientPreferencesScope())
    error(409, "The gateway connection changed.");

  return json(encode(ui.GetPluginActivityResponseSchema, snapshot), { headers: { "cache-control": "no-store" } });
};
