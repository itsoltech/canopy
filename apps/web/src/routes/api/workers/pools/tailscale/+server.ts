import { error, isHttpError } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { snapshot } from "../configuration.server.ts";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = async ({ request }) => {
  const input = await readMessage(request, ui.PoolTailscaleRequestSchema).catch((cause) => {
    if (isHttpError(cause, 415)) throw cause;
    error(400, "Invalid Tailscale settings.");
  });

  return snapshot(await call((api) => api.savePoolTailscale(input, { signal: request.signal })));
};
