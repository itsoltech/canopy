import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { queries, SharedRead } from "#lib/shared/queries.svelte.ts";
import { decode, encode } from "#lib/shared/wire.ts";

/** A linked thread identifies its home project through its qualified thread ID. */
export type RoleScope = { readonly projectId: string } | { readonly threadId: string };

const CATALOG_MAX_AGE_MS = 30_000;

const roleScopeKey = (scope: RoleScope): string =>
  "projectId" in scope ? `project:${scope.projectId}` : `thread:${scope.threadId}`;

const catalogKey = (scope: RoleScope) => `ProjectAgentRoles:${roleScopeKey(scope)}`;

async function fetchAgentRoles(scope: RoleScope, slug = ""): Promise<ui.GetProjectAgentRolesResponse> {
  const body = encode(
    ui.GetProjectAgentRolesRequestSchema,
    create(ui.GetProjectAgentRolesRequestSchema, { ...scope, metadataOnly: !slug, slug }),
  );

  return decode(ui.GetProjectAgentRolesResponseSchema, await requestJson("POST", "/api/agent-roles", body));
}

export function roleCatalogRead(scope: RoleScope) {
  return new SharedRead(queries, catalogKey(scope), () => fetchAgentRoles(scope), CATALOG_MAX_AGE_MS);
}

/** Mention searches join the same cached metadata read as the picker and settings. */
export function listAgentRoles(scope: RoleScope) {
  return queries.read(catalogKey(scope), () => fetchAgentRoles(scope), CATALOG_MAX_AGE_MS);
}

/** Read the current definition and revision only when opening the role editor. */
export async function readAgentRole(projectId: string, slug: string) {
  const result = await fetchAgentRoles({ projectId }, slug);
  const role = result.roles.find((item) => item.slug === slug);

  if (!role && result.issues.length) throw new Error(result.issues[0]!.message);

  return role;
}

/** Also invalidate listings read via a linked thread. */
function forgetListings(): void {
  queries.invalidate((key) => key.startsWith("ProjectAgentRoles:"));
}

/** Creates a role (empty `revision`) or edits the one read at `revision`. */
export async function saveAgentRole(projectId: string, role: ui.ProjectAgentRole): Promise<ui.ProjectAgentRole> {
  const body = encode(
    ui.SaveProjectAgentRoleRequestSchema,
    create(ui.SaveProjectAgentRoleRequestSchema, { projectId, role }),
  );

  const saved = decode(ui.ProjectAgentRoleSchema, await requestJson("PUT", "/api/agent-roles", body));

  forgetListings();

  return saved;
}

/** Copies one Markdown definition (for example a plugin's `agents/<name>.md`) into the project's roles. */
export async function importAgentRole(projectId: string, markdown: string, slug = ""): Promise<ui.ProjectAgentRole> {
  const body = encode(
    ui.ImportProjectAgentRoleRequestSchema,
    create(ui.ImportProjectAgentRoleRequestSchema, { projectId, markdown, slug }),
  );

  const imported = decode(ui.ProjectAgentRoleSchema, await requestJson("POST", "/api/agent-roles/import", body));

  forgetListings();

  return imported;
}

/** Delete the definition only if it still matches the one in the editor. */
export async function deleteAgentRole(projectId: string, role: ui.ProjectAgentRole) {
  const body = encode(
    ui.DeleteProjectAgentRoleRequestSchema,
    create(ui.DeleteProjectAgentRoleRequestSchema, { projectId, slug: role.slug, revision: role.revision }),
  );

  await requestJson("DELETE", "/api/agent-roles", body);
  forgetListings();
}
