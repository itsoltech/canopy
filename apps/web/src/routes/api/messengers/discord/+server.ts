import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { call } from "#lib/server/gateway.ts";
import { readMessengerMessage } from "#lib/server/messenger-body.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessengerMessage(request, ui.ManageDiscordAccessRequestSchema);
  const response = await call((api) => api.manageDiscordAccess(body));

  return json(encode(ui.ManageDiscordAccessResponseSchema, response), {
    headers: { "cache-control": "no-store" },
  });
};
