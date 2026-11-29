import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { uuid } from "../agent-environment/composition.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import type { IssueAccount } from "./issue-access.ts";
import { projectConnectorAccess } from "./project-access.ts";

export function linearSuggestionAccount(sql: SqlClient.SqlClient, owner: string, project: string, account: string) {
  return sql<IssueAccount>`SELECT a.id,a.name,a.connector_type AS provider,a.revision::text
    FROM connector_accounts a WHERE a.id=${account}::uuid AND a.owner_user_id=${owner}::uuid
      AND a.status='connected' AND a.connector_type='linear'
      AND ${projectConnectorAccess(sql, owner, project, { id: sql`a.id`, allProjects: sql`a.all_projects` })}`;
}

export const readSuggestionSettings = (value: JsonValue) =>
  fromJson(ui.ThreadSuggestionSettingsSchema, value, { ignoreUnknownFields: true });

export function linearSelectionChanged(previous: JsonValue | undefined, next: ui.ThreadSuggestionSettings) {
  const stored = readSuggestionSettings(previous ?? {});

  return (
    stored.linearAccountId.toLowerCase() !== next.linearAccountId.toLowerCase() ||
    stored.linearProjectId.toLowerCase() !== next.linearProjectId.toLowerCase()
  );
}

export function suggestionSettingsRow(sql: SqlClient.SqlClient, owner: string, project: string) {
  return sql<{
    settings: JsonValue | null;
    version: string | null;
  }>`SELECT s.settings->'threadSuggestions' AS settings,s.version::text
    FROM projects p LEFT JOIN project_settings s ON s.project_id=p.id
    WHERE p.id=${project}::uuid AND p.owner_user_id=${owner}::uuid AND p.kind='project'
      AND p.archived_at IS NULL AND NOT p.config_deleted`;
}

export function checkSuggestionChange(
  sql: SqlClient.SqlClient,
  owner: string,
  project: string,
  previous: JsonValue | undefined,
  next: ui.ThreadSuggestionSettings | undefined,
  verifiedRevision: string | undefined,
) {
  return Effect.gen(function* () {
    if (!next?.linearAccountId || !linearSelectionChanged(previous, next)) return;
    const [account] = yield* linearSuggestionAccount(sql, owner, project, next.linearAccountId);

    if (!account)
      return yield* Effect.fail(new Invalid("Choose a connected Linear account with access to this project."));

    if (account.revision !== verifiedRevision)
      return yield* Effect.fail(new Invalid("The Linear account changed. Try saving the project again."));
  });
}

export function suggestionPlacement(sql: SqlClient.SqlClient, owner: string, workspace: string) {
  return Effect.gen(function* () {
    if (!uuid(workspace)) return yield* Effect.fail(new Invalid("Choose a workspace for thread suggestions"));

    const [placement] = yield* sql<{
      project_id: string;
      worker_id: string;
      git_origin: string;
      settings: JsonValue | null;
      version: string | null;
    }>`SELECT p.id AS project_id,w.id AS worker_id,ws.git_origin,
        s.settings->'threadSuggestions' AS settings,s.version::text
      FROM project_workspaces ws JOIN projects p ON p.id=ws.project_id JOIN workers w ON w.id=ws.worker_id
      LEFT JOIN project_settings s ON s.project_id=p.id
      WHERE ws.id=${workspace}::uuid AND p.owner_user_id=${owner}::uuid AND p.kind='project'
        AND p.archived_at IS NULL AND NOT p.config_deleted AND ws.archived_at IS NULL
        AND (w.owner_user_id=p.owner_user_id OR w.owner_user_id IS NULL)
        AND w.revoked_at IS NULL AND w.archived_at IS NULL`;

    if (!placement) return yield* Effect.fail(new NotFound("workspace not found"));

    const settings = readSuggestionSettings(placement.settings ?? {});
    const accountId = settings.linearAccountId;

    const [linear] =
      uuid(accountId) && uuid(settings.linearProjectId)
        ? yield* linearSuggestionAccount(sql, owner, placement.project_id, accountId)
        : [];

    return { ...placement, settings, linear };
  });
}

/** Match active turns and the most recent issue references carried into the first active turn. */
export function activeSuggestionIssues(
  sql: SqlClient.SqlClient,
  owner: string,
  project: string,
  urls: readonly string[],
) {
  return sql<{ url: string }>`WITH busy AS (
      SELECT t.id, min(active.ordinal) AS first_ordinal
      FROM threads t JOIN turns active ON active.thread_id=t.id AND active.status IN ('queued','running')
      WHERE t.project_id=${project}::uuid AND t.owner_user_id=${owner}::uuid
        AND t.kind='main' AND t.archived_at IS NULL AND t.deleted_at IS NULL
      GROUP BY t.id
    )
    SELECT DISTINCT mention->>'path' AS url
    FROM busy b JOIN turns r ON r.thread_id=b.id AND (
      r.status IN ('queued','running') OR r.ordinal=(
        SELECT earlier.ordinal FROM turns earlier
        WHERE earlier.thread_id=b.id AND earlier.ordinal<=b.first_ordinal AND earlier.status<>'cancelled'
          AND jsonb_path_exists(earlier.input, '$.mentions[*].issue')
        ORDER BY earlier.ordinal DESC LIMIT 1
      )
    )
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.input->'mentions','[]'::jsonb)) AS mention
    WHERE mention ? 'issue' AND mention->>'path'=ANY(${urls}::text[])`;
}
