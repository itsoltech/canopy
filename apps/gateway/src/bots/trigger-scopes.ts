import { textSet, uuidSet } from "./storage.ts";
import type { ScopeKind, TriggerFilter } from "@canopy/domain/bot-triggers";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { projectInBotScope } from "./project-scope.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function triggerProjectVisible(scope: readonly string[] | undefined, event: string, projectId: string | null) {
  return event === "provider.limit" || projectInBotScope(scope, projectId ?? "");
}

export function localProjectVisible(
  sql: SqlClient.SqlClient,
  scope: readonly string[] | undefined,
  project: Statement.Fragment,
) {
  return scope
    ? sql`${project} IN (${uuidSet(
        sql,
        scope.filter((id) => UUID.test(id)),
      )})`
    : sql`true`;
}

/** PRs and repositories can be shared by several projects, so check their active thread links. */
function visiblePullRequest(sql: SqlClient.SqlClient, scope: readonly string[] | undefined) {
  if (!scope) return sql`true`;

  return sql`EXISTS (SELECT 1 FROM thread_pull_requests l JOIN threads t ON t.id=l.thread_id
    WHERE l.owner_user_id=p.owner_user_id AND l.pull_request_id=p.id AND l.unlinked_at IS NULL
      AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.memory_audience NOT LIKE 'conversation:%'
      AND ${localProjectVisible(sql, scope, sql`t.project_id`)})`;
}

/** The owner's live resources of one kind among `ids`, with the names shown in descriptions. */
export function visibleResources(
  sql: SqlClient.SqlClient,
  owner: string,
  kind: ScopeKind,
  ids: readonly string[],
  /** Checking an event that already happened: a schedule may have finished since. */
  reported = false,
  scope?: readonly string[],
) {
  const uuids = ids.filter((id) => UUID.test(id));

  switch (kind) {
    case "project":
      return sql<{ id: string; name: string }>`SELECT CAST(id AS TEXT) AS id, name FROM projects
        WHERE id IN (${uuidSet(sql, uuids)}) AND owner_user_id = ${owner} AND archived_at IS NULL
          AND ${localProjectVisible(sql, scope, sql`id`)}`;
    case "worker":
      return sql<{ id: string; name: string }>`SELECT CAST(id AS TEXT) AS id, name FROM workers
        WHERE id IN (${uuidSet(sql, uuids)}) AND (owner_user_id = ${owner} OR owner_user_id IS NULL)
          AND revoked_at IS NULL AND archived_at IS NULL`;
    case "thread":
      return sql<{
        id: string;
        name: string;
      }>`SELECT CAST(id AS TEXT) AS id, coalesce(nullif(title, ''), 'Untitled thread') AS name
        FROM threads WHERE id IN (${uuidSet(sql, uuids)}) AND owner_user_id = ${owner}
          AND deleted_at IS NULL AND moved_to IS NULL AND memory_audience NOT LIKE 'conversation:%'
          AND ${localProjectVisible(sql, scope, sql`project_id`)}`;
    case "schedule":
      return sql<{
        id: string;
        name: string;
      }>`SELECT CAST(s.id AS TEXT) AS id, coalesce(nullif(s.name, ''), 'Schedule') AS name
        FROM schedules s JOIN projects p ON p.id = s.project_id
        WHERE s.id IN (${uuidSet(sql, uuids)}) AND p.owner_user_id = ${owner}
          AND (${reported} OR s.status IN ('active', 'paused')) AND s.memory_audience NOT LIKE 'conversation:%'
          AND ${localProjectVisible(sql, scope, sql`s.project_id`)}`;
    case "repository":
      return sql<{ id: string; name: string }>`SELECT DISTINCT repository_name AS id, repository_name AS name
        FROM github_pull_requests p WHERE owner_user_id = ${owner} AND repository_name IN (${textSet(sql, [...ids])})
          AND ${visiblePullRequest(sql, scope)}`;
    case "pull_request":
      return sql<{ id: string; name: string }>`SELECT CAST(id AS TEXT) AS id, repository_name || ' #' || number AS name
        FROM github_pull_requests p WHERE id IN (${uuidSet(sql, uuids)}) AND owner_user_id = ${owner}
          AND ${visiblePullRequest(sql, scope)}`;
    case "profile":
      // Profiles are keyed by harness and id; only native ones report usage.
      return sql<{ id: string; name: string }>`SELECT harness || '/' || id AS id, label AS name FROM provider_instances
        WHERE harness || '/' || id IN (${textSet(sql, [...ids])}) AND (created_by = ${owner} OR created_by IS NULL)
          AND kind = 'native' AND proxy_id IS NULL`;
  }
}

/**
 * Every resource in the filter must be the owner's and live now; returns names by id for the description.
 * The message names the kind, so the bot can look the ids up again.
 */
export function checkTriggerScope(
  sql: SqlClient.SqlClient,
  owner: string,
  filter: TriggerFilter,
  scope?: readonly string[],
) {
  return Effect.gen(function* () {
    const names: Record<string, string> = {};

    for (const [kind, ids] of Object.entries(filter.scope)) {
      // SAFETY: scope keys are scope kinds, validated when the filter was parsed.
      const found = yield* visibleResources(sql, owner, kind as ScopeKind, ids, false, scope);
      const known = new Set(found.map((row) => row.id));
      const missing = ids.filter((id) => !known.has(id));

      if (missing.length)
        return yield* Effect.fail(
          new Invalid(`Unknown or unavailable ${kind} ids: ${missing.join(", ")}. List them again and use their ids.`),
        );

      for (const row of found) names[row.id] = row.name;
    }

    return names;
  });
}

/** Scope rows exist only while the trigger can match. */
export function writeTriggerScopes(
  sql: SqlClient.SqlClient,
  owner: string,
  trigger: { id: string; event: string; filter: TriggerFilter; live: boolean },
) {
  return Effect.gen(function* () {
    yield* sql`DELETE FROM bot_trigger_scopes WHERE trigger_id = ${trigger.id}`;

    if (!trigger.live) return;

    for (const [kind, ids] of Object.entries(trigger.filter.scope))
      for (const id of ids)
        yield* sql`INSERT INTO bot_trigger_scopes(trigger_id, owner_user_id, event, kind, ref_id)
          VALUES (${trigger.id}, ${owner}, ${trigger.event}, ${kind}, ${id}) ON CONFLICT DO NOTHING`;
  });
}
