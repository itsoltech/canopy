import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { queries } from "#lib/shared/queries.svelte.ts";
import { decode, encode } from "#lib/shared/wire.ts";

/**
 * Project agent roles over the BFF (docs/ui-api.md, "Role agentów"). The worker reads and writes the checkout's
 * `.agents/agents` files, so every call names the checkout: a workspace, a worktree of it, or a thread's folder.
 */

export type RoleScope = Omit<MessageInitShape<typeof ui.GetProjectAgentRolesRequestSchema>, "$typeName">;

/** Reading the files waits on the worker. */
const WORKER_TIMEOUT_MS = 30_000;

/** Composers and settings of one checkout share a listing; saving a role refreshes it at once. */
const CATALOG_MAX_AGE_MS = 30_000;

export const roleScopeKey = (scope: RoleScope): string =>
  `${scope.workspaceId ?? ""}|${scope.worktreeId ?? ""}|${scope.threadId ?? ""}`;

const catalogKey = (scope: RoleScope) => `ProjectAgentRoles:${roleScopeKey(scope)}`;

async function fetchAgentRoles(scope: RoleScope): Promise<ui.GetProjectAgentRolesResponse> {
  const body = encode(ui.GetProjectAgentRolesRequestSchema, create(ui.GetProjectAgentRolesRequestSchema, scope));

  return decode(
    ui.GetProjectAgentRolesResponseSchema,
    await requestJson("POST", "/api/agent-roles", body, WORKER_TIMEOUT_MS),
  );
}

/** The roles of a checkout, shared by the tab's composers for a short while (`refresh`: read again now). */
export function listAgentRoles(scope: RoleScope, refresh = false): Promise<ui.GetProjectAgentRolesResponse> {
  const key = catalogKey(scope);

  if (refresh) queries.invalidate(key);

  return queries.read(key, () => fetchAgentRoles(scope), CATALOG_MAX_AGE_MS);
}

/** Roles changed in this checkout: every listing of the project reads again. */
function forgetListings(): void {
  queries.invalidate((key) => key.startsWith("ProjectAgentRoles:"));
}

/** Creates a role (empty `revision`) or edits the one read at `revision`. */
export async function saveAgentRole(scope: RoleScope, role: ui.ProjectAgentRole): Promise<ui.ProjectAgentRole> {
  const body = encode(
    ui.SaveProjectAgentRoleRequestSchema,
    create(ui.SaveProjectAgentRoleRequestSchema, { ...scope, role }),
  );

  const saved = decode(
    ui.ProjectAgentRoleSchema,
    await requestJson("PUT", "/api/agent-roles", body, WORKER_TIMEOUT_MS),
  );

  forgetListings();

  return saved;
}

/** Copies one Markdown definition (for example a plugin's `agents/<name>.md`) into the project's roles. */
export async function importAgentRole(scope: RoleScope, markdown: string, slug = ""): Promise<ui.ProjectAgentRole> {
  const body = encode(
    ui.ImportProjectAgentRoleRequestSchema,
    create(ui.ImportProjectAgentRoleRequestSchema, { ...scope, markdown, slug }),
  );

  const imported = decode(
    ui.ProjectAgentRoleSchema,
    await requestJson("POST", "/api/agent-roles/import", body, WORKER_TIMEOUT_MS),
  );

  forgetListings();

  return imported;
}
