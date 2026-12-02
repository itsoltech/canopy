import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async () => {
  const activity = await call((api) => api.getOwnerActivity({}));

  return json(encode(ui.GetOwnerActivityResponseSchema, activity), { headers: { "cache-control": "no-store" } });
};
