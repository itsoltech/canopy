import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/**
 * Lists roles in the requested project. POST carries the protobuf request.
 */
export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.GetProjectAgentRolesRequestSchema);

  return json(encode(ui.GetProjectAgentRolesResponseSchema, await call((api) => api.getProjectAgentRoles(body))), {
    headers: { "cache-control": "no-store" },
  });
};

/** Creates or edits one project role at its expected revision. */
export const PUT: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.SaveProjectAgentRoleRequestSchema);

  return json(encode(ui.ProjectAgentRoleSchema, await call((api) => api.saveProjectAgentRole(body))));
};

export const DELETE: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.DeleteProjectAgentRoleRequestSchema);
  await call((api) => api.deleteProjectAgentRole(body));

  return json({});
};
