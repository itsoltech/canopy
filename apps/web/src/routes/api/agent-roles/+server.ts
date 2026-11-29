import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/**
 * Project agent roles of a checkout (docs/ui-api.md, "Role agentów"): a read of a workspace, a worktree or a
 * thread's folder. POST only because the request is a protobuf message.
 */
export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.GetProjectAgentRolesRequestSchema);

  return json(encode(ui.GetProjectAgentRolesResponseSchema, await call((api) => api.getProjectAgentRoles(body))), {
    headers: { "cache-control": "no-store" },
  });
};

/** Creates or edits one role file. The worker checks the revision, so a stale edit is refused. */
export const PUT: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.SaveProjectAgentRoleRequestSchema);

  return json(encode(ui.ProjectAgentRoleSchema, await call((api) => api.saveProjectAgentRole(body))));
};
