import { rowLock } from "../store/storage-sql.ts";
import { availableConnector } from "../github/installed-repositories.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { decodeAccountRows, fail, type AccountRow, type ExecutionSource } from "./records.ts";
import type { connectorSealing } from "./sealing.ts";
import { connectorId } from "../config-sync/connector-apply.ts";
import { connectorAccountViews } from "./account-views.ts";
import { projectConnectorAccess } from "./project-access.ts";

/** Owned accounts, their views and the grants that authorize a project or a bot. */
export function connectorAccounts(sql: SqlClient.SqlClient, sealing: ReturnType<typeof connectorSealing>) {
  const { view, views } = connectorAccountViews(sql, sealing);

  const accountColumns = sql`a.id,a.owner_user_id,a.connector_type,a.name,a.namespace,a.url,a.transport,
    a.auth_kind,a.github_allow_writes,a.credentials,a.legacy_headers,a.status,a.error,a.all_projects,a.no_project,
    a.all_bots,CAST(a.revision AS TEXT) AS revision,a.last_used_at,a.slack_team_id,a.slack_refresh_attempt,a.slack_refresh_started_at`;

  const owned = (user: string, id: string, lock = false) =>
    Effect.flatMap(connectorId(sql, user, id), (local) =>
      sql<AccountRow>`SELECT ${accountColumns},a.tools FROM connector_accounts a WHERE a.owner_user_id=${user} AND
        ((a.id=${local} AND a.connector_type<>'github_repository') OR (a.id=${id} AND a.connector_type='github_repository'))
        ORDER BY (a.connector_type='github_repository') DESC LIMIT 1 ${lock ? rowLock(sql) : sql``}`.pipe(
        Effect.map(decodeAccountRows(sql)),
        Effect.flatMap((r) => (r[0] ? Effect.succeed(r[0]) : fail("Connector account not found"))),
      ),
    );

  const editable = (user: string, id: string) =>
    owned(user, id, true).pipe(
      Effect.flatMap((row) =>
        row.connector_type === "github_repository"
          ? fail("Open GitHub in Canopy to manage agent access")
          : Effect.succeed(row),
      ),
    );

  const authorize = (source: ExecutionSource, connected = true) =>
    Effect.gen(function* () {
      const account = yield* owned(source.userId, source.accountId);

      if (connected && account.status !== "connected")
        return yield* fail("Connector needs reconnect or is disconnected");

      if (source.threadId) {
        const allowed = yield* sql`SELECT 1 FROM threads t JOIN workers w ON w.id=t.worker_id
          JOIN connector_accounts a ON a.id=${account.id} AND a.revision=CAST(${account.revision} AS BIGINT)
          WHERE t.id=${source.threadId} AND t.owner_user_id=${source.userId}
          AND t.runtime='worker' AND t.archived_at IS NULL AND t.deleted_at IS NULL
          AND w.id=${source.workerId ?? null} AND w.revoked_at IS NULL AND w.archived_at IS NULL
          AND (w.owner_user_id=${source.userId} OR w.owner_user_id IS NULL)
          AND ${projectConnectorAccess(sql, source.userId, sql`t.project_id`, {
            id: sql`a.id`,
            allProjects: sql`a.all_projects`,
            noProject: sql`a.no_project`,
          })}`;

        if (!allowed.length) return yield* fail("Connector access denied");
      } else if (source.botId) {
        const bot =
          yield* sql`SELECT id FROM bots WHERE id=${source.botId} AND owner_user_id=${source.userId} AND deleted_at IS NULL AND archived_at IS NULL`;

        const grant =
          yield* sql`SELECT 1 FROM connector_bot_grants WHERE account_id=${account.id} AND bot_id=${source.botId}`;

        if (!bot.length || (!account.all_bots && !grant.length)) return yield* fail("Connector access denied");
      } else return yield* fail("Connector access denied");

      return account;
    });

  const list = (
    user: string,
    scope: { projectId?: string; threadId?: string; workerId?: string; botId?: string; connectorType?: string } = {},
    metadataOnly = false,
  ) =>
    Effect.gen(function* () {
      let projectId = scope.projectId;

      if (scope.threadId) {
        const row = (yield* sql<{
          project_id: string;
        }>`SELECT project_id FROM threads WHERE id=${scope.threadId}
          AND owner_user_id=${user} AND deleted_at IS NULL AND runtime='worker'`)[0];

        if (!row) return yield* fail("Thread not found");
        projectId = row.project_id;
      }

      if (
        scope.botId &&
        !(yield* sql`SELECT id FROM bots WHERE id=${scope.botId} AND owner_user_id=${user} AND deleted_at IS NULL`)
          .length
      )
        return yield* fail("Bot not found");

      const rows = yield* sql<AccountRow>`SELECT ${accountColumns},
      (SELECT CAST(g.revision AS TEXT) FROM github_accounts g WHERE g.id=a.github_account_id AND g.owner_user_id=a.owner_user_id) AS github_account_revision,
      CASE WHEN ${metadataOnly} THEN '[]' ELSE a.tools END AS tools
      FROM connector_accounts a WHERE owner_user_id=${user}
      AND ${availableConnector(sql, user, "a")}
      AND (${!metadataOnly || !!scope.threadId || !!scope.botId} OR a.connector_type<>'github_repository')
      AND (CAST(${scope.connectorType ?? null} AS TEXT) IS NULL OR a.connector_type=${scope.connectorType ?? null})
      AND ${
        projectId
          ? projectConnectorAccess(sql, user, projectId, {
              id: sql`a.id`,
              allProjects: sql`a.all_projects`,
              // Only thread catalogs use the scratch scope. Project-only reads also back worktree cleanup.
              noProject: scope.threadId || scope.workerId ? sql`a.no_project` : false,
            })
          : sql`true`
      }
      AND (CAST(${scope.botId ?? null} AS TEXT) IS NULL OR (a.all_bots OR EXISTS(SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=${scope.botId ?? null})))
      ORDER BY connector_type, name, id`.pipe(Effect.map(decodeAccountRows(sql)));

      return rows;
    });

  const audit = (
    source: ExecutionSource,
    tool: string,
    outcome: string,
  ) => sql`INSERT INTO connector_audit(account_id,owner_user_id,worker_id,thread_id,bot_id,tool,outcome)
    VALUES (${source.accountId},${source.userId},${source.workerId ?? null},${source.threadId ?? null},${source.botId ?? null},${tool.slice(0, 128)},${outcome})`;

  return { owned, editable, view, views, authorize, list, audit };
}

export type ConnectorBase = ReturnType<typeof connectorSealing> & ReturnType<typeof connectorAccounts>;
