import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const reply = (plans: ui.ReleasePlans) =>
  json(encode(ui.ReleasePlansSchema, plans), { headers: { "cache-control": "no-store" } });

export const GET: RequestHandler = async ({ url, request }) => {
  const releaseId = url.searchParams.get("id") ?? "";

  return reply(await call((api) => api.getReleasePlans({ releaseId }, { signal: request.signal })));
};

export const POST: RequestHandler = async ({ request }) => {
  const input = await readMessage(request, ui.ChangeReleasePlanRequestSchema);

  return reply(await call((api) => api.changeReleasePlan(input, { signal: request.signal })));
};
