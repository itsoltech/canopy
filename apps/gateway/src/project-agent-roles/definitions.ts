import { create, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import {
  importSlug,
  MAX_ROLE_BYTES,
  parseRoleDocument,
  RoleDocumentError,
  roleSlug,
  serializeRole,
} from "@canopy/domain/project-agent-role-markdown";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { randomBytes } from "node:crypto";
import { unwrap } from "../api/ui-errors.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { Invalid } from "../store/errors.ts";
import {
  mutateRoleDocument,
  ProjectRoleConflict,
  readRoleDocuments,
  validatedRole,
} from "../store/project-agent-roles.ts";

type ListOptions = { slug?: string; metadataOnly?: boolean };

const MAX_RESULT_BYTES = 2 * 1024 * 1024;

async function run<A, E>(
  core: GatewayCore,
  action: (sql: SqlClient.SqlClient, owner: string) => Effect.Effect<A, E>,
): Promise<A> {
  const { actions, options } = core[coreState];

  try {
    return await actions.run(SqlClient.SqlClient.use((sql) => action(sql, options.userId)));
  } catch (cause) {
    const error = unwrap(cause);

    if (error instanceof ProjectRoleConflict) throw new ConnectError(error.message, Code.Aborted);
    throw cause;
  }
}

export function listDefinitions(core: GatewayCore, projectId: string, options: ListOptions = {}) {
  return run(core, (sql, owner) =>
    Effect.gen(function* () {
      const requested = options.slug;

      if (requested) yield* validatedRole(() => roleSlug(requested));
      const catalog = create(ui.GetProjectAgentRolesResponseSchema);
      let total = 0;

      yield* readRoleDocuments(
        sql,
        owner,
        projectId,
        options,
        ({ slug, markdown, revision, provider_binding }, bindings) => {
          try {
            const parsed = parseRoleDocument(Buffer.from(markdown), slug, "");
            const role = bindings?.resolve(parsed.role, provider_binding) ?? parsed.role;
            role.revision = options.metadataOnly ? "" : revision;
            total += toBinary(ui.ProjectAgentRoleSchema, role).length;

            if (total > MAX_RESULT_BYTES) {
              catalog.issues.push(
                create(ui.ProjectAgentRoleIssueSchema, {
                  message: "The role catalog exceeded 2 MiB. Reduce the size of the definitions.",
                }),
              );

              return false;
            }

            catalog.roles.push(role);
          } catch (cause) {
            if (!(cause instanceof RoleDocumentError)) throw cause;
            catalog.issues.push(create(ui.ProjectAgentRoleIssueSchema, { slug, message: cause.message }));
          }

          return true;
        },
      );

      return catalog;
    }),
  );
}

function validateRevision(revision: string) {
  if (!/^[a-f0-9]{64}$/.test(revision)) throw new Invalid("Refresh the role before editing.");
}

function definition(content: Buffer, role: ui.ProjectAgentRole, revision: string, adoptedRevision: string | null) {
  role.revision = revision;

  return {
    markdown: content,
    revision,
    frontmatterBytes: content.length - Buffer.byteLength(role.instructions),
    adopted_revision: adoptedRevision,
  };
}

export function saveDefinition(core: GatewayCore, projectId: string, role: ui.ProjectAgentRole) {
  return run(core, (sql, owner) =>
    mutateRoleDocument(sql, owner, projectId, role.slug, core.computers?.config?.store.key, (current, bindings) => {
      if (role.revision) validateRevision(role.revision);

      if (
        role.name.length > 128 ||
        role.description.length > 2048 ||
        role.model.length > 192 ||
        role.provider.length > 192 ||
        role.effort.length > 64 ||
        Buffer.byteLength(role.instructions) > MAX_ROLE_BYTES
      )
        throw new Invalid("The role is too large. Keep each Markdown definition under 64 KiB.");

      const source = current?.markdown ? Buffer.from(current.markdown) : undefined;
      const previous = source && parseRoleDocument(source, role.slug, "");
      const binding = current?.provider_binding;

      const visible =
        previous && bindings && binding ? bindings.resolve({ ...previous.role }, binding) : previous?.role;

      const sameProvider =
        !!previous && (role.provider === previous.role.provider || role.provider === visible?.provider);

      const content = serializeRole(sameProvider ? { ...role, provider: previous.role.provider } : role, previous);
      const parsed = parseRoleDocument(content, role.slug, "").role;
      const saved = sameProvider && bindings && binding ? bindings.resolve(parsed, binding) : parsed;

      if (source?.equals(content) && current) {
        saved.revision = current.revision;

        return { value: saved };
      }

      if (!role.revision && source)
        throw new ProjectRoleConflict("A role with this slug already exists. Open it before editing.");

      if (role.revision && (!source || current?.revision !== role.revision))
        throw new ProjectRoleConflict("The role changed or was removed. Refresh it before saving.");

      const next = definition(content, saved, randomBytes(32).toString("hex"), current?.adopted_revision ?? null);

      return { value: saved, next: { ...next, preserveBinding: sameProvider } };
    }),
  );
}

export function importDefinition(core: GatewayCore, projectId: string, requestedSlug: string, markdown: string) {
  return run(core, (sql, owner) =>
    Effect.gen(function* () {
      const content = Buffer.from(markdown);
      const { role } = yield* validatedRole(() => parseRoleDocument(content, "", ""));
      const slug = yield* validatedRole(() => (requestedSlug ? roleSlug(requestedSlug) : importSlug(role.name)));
      role.slug = slug;

      return yield* mutateRoleDocument(
        sql,
        owner,
        projectId,
        slug,
        core.computers?.config?.store.key,
        (current, bindings) => {
          if (current?.markdown) {
            if (!content.equals(current.markdown))
              throw new ProjectRoleConflict(
                "A role with this slug already exists. Choose a different slug before importing.",
              );
            role.revision = current.revision;

            return { value: bindings?.resolve(role, current.provider_binding) ?? role };
          }

          const next = definition(content, role, randomBytes(32).toString("hex"), current?.adopted_revision ?? null);

          return { value: role, next };
        },
      );
    }),
  );
}

export function deleteDefinition(core: GatewayCore, projectId: string, slug: string, revision: string) {
  return run(core, (sql, owner) =>
    mutateRoleDocument(sql, owner, projectId, slug, core.computers?.config?.store.key, (current) => {
      validateRevision(revision);

      if (current?.revision !== revision)
        throw new ProjectRoleConflict("The role changed or was removed. Refresh it before deleting.");

      if (!current.markdown) return { value: undefined };

      return { value: undefined, next: { ...current, markdown: null, frontmatterBytes: null } };
    }),
  );
}

type Adoption = "adopted" | "existing" | "conflict";

/** Runs in the source checkpoint transaction. Old workers' open editors can still use the original content hash. */
export function adoptDefinitionInStore(
  sql: SqlClient.SqlClient,
  owner: string,
  projectId: string,
  slug: string,
  markdown: Uint8Array,
  key?: Buffer,
) {
  return mutateRoleDocument<Adoption>(sql, owner, projectId, slug, key, (current) => {
    const content = Buffer.from(markdown);
    const { role } = parseRoleDocument(content, slug, "");
    const digest = role.revision;

    if (current) {
      if (!current.markdown || content.equals(current.markdown) || current.adopted_revision === digest)
        return { value: "existing" };

      return { value: "conflict" };
    }

    return { value: "adopted", next: definition(content, role, digest, digest) };
  });
}
