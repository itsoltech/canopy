import { rowLock } from "../store/storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { RoleDocumentError, roleSlug } from "@canopy/domain/project-agent-role-markdown";
import { isUuid } from "../store/agent-bus-queries.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { configLock } from "../config-sync/persistence.ts";
import { recordRoleChange } from "../config-sync/project-role-records.ts";
import { roleProviderBindings } from "../config-sync/project-role-bindings.ts";
import type { RoleBinding } from "../config-sync/project-role-values.ts";

type RoleRow = { revision: string; markdown: Uint8Array | null; adopted_revision: string | null };

type Bindings = Effect.Success<ReturnType<typeof roleProviderBindings>>;

type StoredRole = RoleRow & { provider_binding: RoleBinding | null };

type RoleMutation<A> = {
  value: A;
  next?: RoleRow & { frontmatterBytes: number | null; preserveBinding?: boolean };
};

export class ProjectRoleConflict extends Invalid {}

export function validatedRole<A>(run: () => A) {
  return Effect.try({
    try: run,
    catch: (cause) => {
      if (cause instanceof RoleDocumentError) return new Invalid(cause.message);

      if (cause instanceof Invalid) return cause;
      throw cause;
    },
  });
}

function ownedProject(sql: SqlClient.SqlClient, owner: string, projectId: string, lock: Statement.Fragment) {
  return Effect.gen(function* () {
    if (!isUuid(projectId)) return yield* Effect.fail(new Invalid("Invalid project ID."));

    const [project] = yield* sql<{
      id: string;
    }>`SELECT id FROM projects WHERE id = ${projectId} AND owner_user_id = ${owner}
      AND kind = 'project' AND archived_at IS NULL AND NOT config_deleted ${rowLock(sql, lock)}`;

    if (!project) return yield* Effect.fail(new NotFound("project not found"));

    return project.id;
  });
}

/** Also locks the namespace when a slug does not exist yet, so concurrent creates and adoption are ordered. */
export function mutateRoleDocument<A>(
  sql: SqlClient.SqlClient,
  owner: string,
  requestedId: string,
  slug: string,
  key: Buffer | undefined,
  mutate: (current: StoredRole | undefined, bindings?: Bindings) => RoleMutation<A>,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* validatedRole(() => roleSlug(slug));

      if (key) yield* configLock(sql, owner);
      const projectId = yield* ownedProject(sql, owner, requestedId, sql`FOR NO KEY UPDATE`);

      const [current] =
        yield* sql<StoredRole>`SELECT markdown, revision, adopted_revision, provider_binding FROM project_agent_roles
      WHERE project_id = ${projectId} AND slug = ${slug}`.pipe(Effect.map(jsonRows(sql, "provider_binding")));

      const bindings = current?.provider_binding ? yield* roleProviderBindings(sql, owner) : undefined;
      const { value, next } = yield* validatedRole(() => mutate(current, bindings));

      if (next) {
        yield* sql`INSERT INTO project_agent_roles
        (project_id, slug, revision, markdown, frontmatter_bytes, adopted_revision)
      VALUES (${projectId}, ${slug}, ${next.revision}, ${next.markdown}, ${next.frontmatterBytes}, ${next.adopted_revision})
      ON CONFLICT (project_id, slug) DO UPDATE SET revision = excluded.revision, markdown = excluded.markdown,
        frontmatter_bytes = excluded.frontmatter_bytes, adopted_revision = excluded.adopted_revision,
        provider_binding = CASE WHEN ${next.preserveBinding === true} THEN project_agent_roles.provider_binding END`;

        if (key) yield* recordRoleChange(sql, owner, projectId, slug, next, key);
      }

      return value;
    }),
  );
}

type ListedDocument = { slug: string; markdown: Uint8Array; revision: string; provider_binding: RoleBinding | null };

/** Read only the YAML prefix for list_agents. Page the raw bytes so even large collections stay bounded. */
export function readRoleDocuments(
  sql: SqlClient.SqlClient,
  owner: string,
  projectId: string,
  options: { slug?: string; metadataOnly?: boolean },
  include: (row: ListedDocument, bindings?: Bindings) => boolean,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      // An exact lookup can be followed by adoption inside the same caller transaction.
      const lock = options.slug ? sql`FOR KEY SHARE` : sql`FOR SHARE`;
      yield* ownedProject(sql, owner, projectId, lock);

      const content = options.metadataOnly ? sql`substr(markdown, 1, frontmatter_bytes)` : sql`markdown`;

      const filter = options.slug ? sql`AND slug = ${options.slug}` : sql``;
      let bindings: Bindings | undefined;
      let after = "";

      while (true) {
        const rows =
          yield* sql<ListedDocument>`SELECT slug, revision, provider_binding, ${content} AS markdown FROM project_agent_roles
        WHERE project_id = ${projectId} AND markdown IS NOT NULL AND slug > ${after} ${filter}
        ORDER BY slug LIMIT 32`.pipe(Effect.map(jsonRows(sql, "provider_binding")));

        if (!bindings && rows.some((row) => row.provider_binding)) bindings = yield* roleProviderBindings(sql, owner);

        for (const row of rows) {
          if (!include(row, bindings)) return;
          after = row.slug;
        }

        if (rows.length < 32) return;
      }
    }),
  );
}
