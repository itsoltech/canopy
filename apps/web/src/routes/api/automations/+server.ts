import { ui } from "@canopy/contracts";
import { json } from "@sveltejs/kit";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const headers = { "cache-control": "no-store" };

export const GET: RequestHandler = async ({ request }) => {
  const response = await call((api) => api.listAutomations({}, { signal: request.signal }));

  return json(encode(ui.ListAutomationsResponseSchema, response), { headers });
};

export const PUT: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.SaveAutomationRequestSchema);
  const automation = await call((api) => api.saveAutomation(body, { signal: request.signal }));

  return json(encode(ui.AutomationSchema, automation), { headers });
};

export const DELETE: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.DeleteAutomationRequestSchema);
  await call((api) => api.deleteAutomation(body, { signal: request.signal }));

  return new Response(null, { status: 204 });
};
