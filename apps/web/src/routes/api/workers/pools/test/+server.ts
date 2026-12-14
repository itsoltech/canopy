import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import { noStore } from "../configuration.server.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.TestPoolWorkerRequestSchema);
  const result = await call((api) => api.testPoolWorker(body, { signal: request.signal }));

  return json(encode(ui.WorkerPoolLeaseSchema, result), noStore);
};
