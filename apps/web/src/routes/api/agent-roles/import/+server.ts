import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/** Copies one Markdown agent definition (a plugin's `agents/*.md`) into the project's roles. */
export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.ImportProjectAgentRoleRequestSchema);

  return json(encode(ui.ProjectAgentRoleSchema, await call((api) => api.importProjectAgentRole(body))));
};
