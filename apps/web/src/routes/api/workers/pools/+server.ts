import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { snapshot } from "./configuration.server.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request }) =>
  snapshot(await call((api) => api.listWorkerPools({}, { signal: request.signal })));

export const PUT: RequestHandler = async ({ request }) => {
  const policy = await readMessage(request, ui.WorkerPoolPolicySchema);

  return snapshot(await call((api) => api.saveWorkerPoolPolicy(policy, { signal: request.signal })));
};
