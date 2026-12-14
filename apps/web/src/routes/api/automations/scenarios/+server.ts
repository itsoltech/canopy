import { ui } from "@canopy/contracts";
import { json } from "@sveltejs/kit";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const headers = { "cache-control": "no-store" };

export const GET: RequestHandler = async ({ request, url }) => {
  const automationId = url.searchParams.get("automationId") ?? "";
  const response = await call((api) => api.listAutomationScenarios({ automationId }, { signal: request.signal }));

  return json(encode(ui.AutomationScenariosSchema, response), { headers });
};

export const PUT: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.SaveAutomationScenariosRequestSchema);
  const response = await call((api) => api.saveAutomationScenarios(body, { signal: request.signal }));

  return json(encode(ui.AutomationScenariosSchema, response), { headers });
};
