import { ui } from "@canopy/contracts";
import { json } from "@sveltejs/kit";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.RunAutomationRequestSchema);
  const automation = await call((api) => api.runAutomation(body, { signal: request.signal }));

  return json(encode(ui.AutomationSchema, automation), { headers: { "cache-control": "no-store" } });
};
