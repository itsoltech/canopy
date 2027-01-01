import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import { noStore, readConfiguration } from "../configuration.server.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const config = await readConfiguration(request);
  const result = await call((api) => api.checkPoolConfiguration(config, { signal: request.signal }));

  return json(encode(ui.PoolCheckResultSchema, result), noStore);
};
