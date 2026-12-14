import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.ManagePoolWorkerRequestSchema);
  const result = await call((api) => api.managePoolWorker(body, { signal: request.signal }));

  return json(encode(ui.WorkerPoolLeaseSchema, result), { headers: { "cache-control": "no-store" } });
};
