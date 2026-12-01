import { jsonRows } from "../sql-values.ts";
import { parseRoleDocument } from "@canopy/domain/project-agent-role-markdown";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { encryptSecret } from "../store/secrets.ts";
import { instanceIds } from "./aliases.ts";
import { fieldAncestry } from "./ancestry.ts";
import { nextClock } from "./clock.ts";
import { configLock, emptyRecord, saveRecord } from "./persistence.ts";
import { sharedBinding } from "./project-role-bindings.ts";
import { isRoleBinding, isRoleValue, ROLE_KIND, roleDigest, type RoleDocumentValue } from "./project-role-values.ts";
import { recordOf } from "./provider-apply.ts";
import { pruneSecrets, storeSecret } from "./secrets.ts";

type DocumentRow = { revision: string; markdown: Uint8Array | null; adopted_revision: string | null };

/** The caller has locked the owner's clock before modifying the project. */
export function recordRoleChange(
  sql: SqlClient.SqlClient,
  owner: string,
  project: string,
  slug: string,
  document: DocumentRow,
  key: Buffer,
) {
  return Effect.gen(function* () {
    const [scope] = yield* sql<{
      node_id: string;
      global_id: string;
      provider_binding: RoleDocumentValue["binding"];
    }>`SELECT i.node_id,
      coalesce(r.global_id,CAST(p.id AS text)) AS global_id,d.provider_binding FROM projects p JOIN project_agent_roles d
      ON d.project_id=p.id AND d.slug=${slug} JOIN computer_identity i USING(owner_user_id)
      LEFT JOIN config_items r ON r.owner_user_id=p.owner_user_id AND r.kind='project' AND r.local_id=CAST(p.id AS text)
      WHERE p.owner_user_id=${owner} AND p.id=${project} AND p.kind='project' AND NOT p.config_deleted`.pipe(
      Effect.map(jsonRows(sql, "provider_binding")),
    );

    if (!scope) return;
    const clock = yield* configLock(sql, owner);
    const id = `${scope.global_id}:${slug}`;
    const row = (yield* recordOf(sql, owner, ROLE_KIND, id)) ?? emptyRecord(ROLE_KIND, id);
    const previous = row.fields["document"]?.value;
    const content = document.markdown && Buffer.from(document.markdown);
    const hash = content && roleDigest(content);

    if (row.schema_version !== 1)
      return yield* Effect.fail(new Invalid("Update Canopy before changing this shared role."));

    if (isRoleValue(previous) && previous.revision === document.revision && previous.hash === hash) return;

    const provider = content ? parseRoleDocument(content, slug, "").role.provider : "";
    const retained = isRoleBinding(scope.provider_binding) ? scope.provider_binding : null;

    const binding =
      retained ?? (provider ? sharedBinding(yield* instanceIds(sql, owner, true), provider, scope.node_id) : null);

    const value: RoleDocumentValue = { revision: document.revision, adopted: document.adopted_revision, hash, binding };
    const hlc = nextClock(clock.hlc, scope.node_id);
    row.fields["document"] = {
      value,
      hlc,
      ...(yield* fieldAncestry(sql, owner, row, "document")),
      edited: !hash || document.revision !== document.adopted_revision,
    };
    row.local_id = `${project}:${slug}`;
    row.unsupported = "";

    yield* sql`UPDATE project_agent_roles SET provider_binding=${binding && JSON.stringify(binding)}
      WHERE project_id=${project} AND slug=${slug}`;

    if (content) yield* storeSecret(sql, owner, row, "document", hlc, encryptSecret(key, content.toString("base64")));
    yield* pruneSecrets(sql, owner, row);
    yield* saveRecord(sql, owner, row, hlc);
  });
}

/** A desktop identity may first be created after documents were saved. Seed missing records in bounded pages. */
export function seedProjectRoles(sql: SqlClient.SqlClient, owner: string, key: Buffer) {
  return Effect.gen(function* () {
    let after = "";

    while (true) {
      const rows = yield* sql<DocumentRow & { project_id: string; slug: string }>`SELECT d.* FROM project_agent_roles d
        JOIN projects p ON p.id=d.project_id WHERE p.owner_user_id=${owner} AND p.kind='project' AND NOT p.config_deleted
        AND CAST(d.project_id AS text)||':'||d.slug > ${after} AND NOT EXISTS (
          SELECT 1 FROM config_items r WHERE r.owner_user_id=p.owner_user_id AND r.kind=${ROLE_KIND}
          AND r.local_id=CAST(d.project_id AS text)||':'||d.slug)
        ORDER BY CAST(d.project_id AS text)||':'||d.slug LIMIT 32`;

      for (const row of rows) yield* recordRoleChange(sql, owner, row.project_id, row.slug, row, key);

      if (rows.length < 32) return;
      const last = rows.at(-1)!;
      after = `${last.project_id}:${last.slug}`;
    }
  });
}
