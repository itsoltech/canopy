import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import { noStore, readConfiguration, snapshot } from "../configuration.server.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const ref = await readMessage(request, ui.PoolReferenceSchema);
  const config = await call((api) => api.getPoolConfiguration(ref, { signal: request.signal }));

  return json(encode(ui.PoolConfigurationSchema, { ...config, credentials: {} }), noStore);
};

export const PUT: RequestHandler = async ({ request }) => {
  const config = await readConfiguration(request);

  return snapshot(await call((api) => api.savePoolConfiguration(config, { signal: request.signal })));
};

export const DELETE: RequestHandler = async ({ request }) => {
  const ref = await readMessage(request, ui.PoolReferenceSchema);

  return snapshot(await call((api) => api.deletePoolConfiguration(ref, { signal: request.signal })));
};
