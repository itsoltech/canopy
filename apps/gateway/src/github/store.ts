import { githubRows } from "./storage.ts";
import { isSqlite, rowLock, databaseNow } from "../store/storage-sql.ts";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decryptSecret, encryptSecret, SECRETS_KEY_ID } from "@canopy/db/secrets";
import { accountView, notFound, TokenPair, type AccountRow } from "./records.ts";
import { githubAcceptance } from "./store-acceptance.ts";
import { githubAttempts } from "./store-attempts.ts";
import { githubAgentAccessStore } from "./store-agent-access.ts";
import { githubCatalogue } from "./store-catalogue.ts";
import { githubCache, lockGitHubCache } from "./store-cache.ts";
import { githubPullRequests } from "./store-pull-requests.ts";
import { githubDetectionStore } from "./store-detection.ts";
import { githubUpdateStore } from "./update-account.ts";
import { githubMergeArchiveStore } from "./store-merge-archive.ts";
import { githubPollingStore } from "./store-polling.ts";
import { githubMutationsStore } from "./store-mutations.ts";
import { githubRepositoryAccess } from "./store-repository-access.ts";
import { githubCitations } from "./store-citations.ts";
import { projectRepositories } from "./store-project-repositories.ts";
import { projectPrThreadLinks } from "./store-pr-thread-links.ts";
import { queryMethods } from "../diagnostics/query-context.ts";

export function githubStore(sql: SqlClient.SqlClient, key: Buffer) {
  const seal = (value: TokenPair) => encryptSecret(key, JSON.stringify(value));

  // SAFETY: callers open connected device accounts; every transition removing their pair also clears that status.
  const open = (row: AccountRow) =>
    Schema.decodeUnknownSync(TokenPair)(JSON.parse(decryptSecret(key, row.credentials!)));

  const owned = (owner: string, id: string) =>
    Effect.gen(function* () {
      const row = (yield* sql<AccountRow>`SELECT * FROM github_accounts WHERE owner_user_id=${owner} AND id=${id}`.pipe(
        githubRows(sql),
      ))[0];

      if (!row) return yield* Effect.fail(notFound());

      return row;
    });

  const audit = (owner: string, action: string, id: string, client = "") =>
    sql`INSERT INTO audit_log (id,actor_user_id,action,target_type,target_id,details)
      VALUES (${Bun.randomUUIDv7()},${owner},${`github.${action}`},'github_account',${id.toLowerCase()},${JSON.stringify({ client })})`;

  const clear = (owner: string, id: string, status: string) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<AccountRow>`UPDATE github_accounts SET status=${status},credentials=NULL,key_id=NULL,
      refresh_lease=NULL,refresh_lease_until=NULL,catalog_verified_at=NULL,revision=revision+1,updated_at=${databaseNow(sql)}
      WHERE owner_user_id=${owner} AND id=${id} RETURNING *`.pipe(githubRows(sql));

        if (!rows[0]) return yield* Effect.fail(notFound());
        yield* sql`DELETE FROM github_installations WHERE owner_user_id=${owner} AND account_id=${id}`;
        yield* lockGitHubCache(sql, owner);
        yield* sql`DELETE FROM github_pr_cache WHERE owner_user_id=${owner} AND account_id=${id}`;
        yield* sql`UPDATE github_pull_requests SET summary=NULL,summary_account_id=NULL
          WHERE owner_user_id=${owner} AND summary_account_id=${id}`;
        yield* sql`UPDATE threads SET newest_pull_request=NULL,pull_request_revision=pull_request_revision+1
          WHERE owner_user_id=${owner} AND id IN (SELECT l.thread_id FROM thread_pull_requests l
          JOIN github_pull_requests p ON p.owner_user_id=l.owner_user_id AND p.id=l.pull_request_id
          JOIN github_repository_accounts r ON r.owner_user_id=p.owner_user_id AND r.repository_id=p.repository_id
          WHERE r.owner_user_id=${owner} AND r.account_id=${id})`;
        yield* audit(owner, status, id);

        return accountView(rows[0]);
      }),
    );

  const saveAccount = (owner: string, userId: string, login: string, tokens: TokenPair, accountType: string) =>
    sql<AccountRow>`INSERT INTO github_accounts(id,owner_user_id,github_user_id,login,account_type,auth_kind,status,credentials,key_id)
      VALUES (${Bun.randomUUIDv7()},${owner},${userId},${login},${accountType},'device','connected',${seal(tokens)},${SECRETS_KEY_ID})
      ON CONFLICT (owner_user_id,host,github_user_id) DO UPDATE SET login=excluded.login,status='connected',
      account_type=excluded.account_type,auth_kind='device',connector_account_id=NULL,connector_revision=NULL,
      credentials=excluded.credentials,key_id=excluded.key_id,refresh_lease=NULL,refresh_lease_until=NULL,
      revision=github_accounts.revision+1,catalog_verified_at=NULL,updated_at=${databaseNow(sql)} RETURNING *`.pipe(
      githubRows(sql),
    );

  return {
    projectPrTransaction: sql.withTransaction,
    ...githubAgentAccessStore(sql),
    ...githubMutationsStore(sql),
    ...githubUpdateStore(sql),
    ...githubPollingStore(sql),
    ...githubMergeArchiveStore(sql),
    owned,
    open,
    audit,
    clear,
    list: (owner: string) =>
      sql<AccountRow>`SELECT a.*,
        (SELECT ${
          isSqlite(sql)
            ? sql`json_group_array(json_object('repositoryId',c.github_repository_id,'repositoryName',c.github_repository_name) ORDER BY c.github_repository_name)`
            : sql`jsonb_agg(jsonb_build_object('repositoryId',c.github_repository_id,'repositoryName',c.github_repository_name) ORDER BY c.github_repository_name)`
        }
          FROM connector_accounts c WHERE c.owner_user_id=a.owner_user_id AND c.github_account_id=a.id AND
          (EXISTS(SELECT 1 FROM connector_project_grants g WHERE g.account_id=c.id) OR EXISTS(SELECT 1 FROM connector_bot_grants g WHERE g.account_id=c.id))) AS agent_repositories,
        (SELECT CAST(count(*) AS INTEGER) FROM github_installations i WHERE i.owner_user_id=a.owner_user_id AND i.account_id=a.id) AS installation_count,
        (SELECT CAST(count(*) AS INTEGER) FROM github_installation_repositories r WHERE r.owner_user_id=a.owner_user_id AND r.account_id=a.id) AS repository_count
        FROM github_accounts a WHERE a.owner_user_id=${owner} ORDER BY a.created_at,a.id`.pipe(githubRows(sql)),
    refreshClaim: (row: AccountRow, lease: string, now: number) =>
      sql<AccountRow>`UPDATE github_accounts SET refresh_lease=${lease},refresh_lease_until=${new Date(now + 30_000)}
        WHERE owner_user_id=${row.owner_user_id} AND id=${row.id} AND revision=CAST(${row.revision} AS BIGINT)
        AND status='connected' AND refresh_lease IS NULL RETURNING *`.pipe(githubRows(sql)),
    refreshFinish: (row: AccountRow, lease: string, tokens: TokenPair, now: number) =>
      sql<AccountRow>`UPDATE github_accounts SET credentials=${seal(tokens)},key_id=${SECRETS_KEY_ID},revision=revision+1,
        refresh_lease=NULL,refresh_lease_until=NULL,updated_at=${databaseNow(sql)}
        WHERE owner_user_id=${row.owner_user_id} AND id=${row.id} AND revision=CAST(${row.revision} AS BIGINT)
        AND status='connected' AND refresh_lease=${lease} AND refresh_lease_until>${new Date(now)} RETURNING *`.pipe(
        githubRows(sql),
      ),
    clearRevision: (row: AccountRow) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const current = yield* sql<AccountRow>`SELECT * FROM github_accounts WHERE owner_user_id=${row.owner_user_id}
        AND id=${row.id} AND revision=CAST(${row.revision} AS BIGINT) ${rowLock(sql)}`.pipe(githubRows(sql));

          if (current[0]) yield* clear(row.owner_user_id, row.id, "needs_reconnect");
        }),
      ),
    ...githubAttempts(sql, key, saveAccount, audit),
    ...githubCatalogue(sql),
    ...queryMethods("github.cache", githubCache(sql)),
    ...queryMethods("github.pull_requests", githubPullRequests(sql)),
    ...queryMethods("github.pull_requests", githubAcceptance(sql)),
    ...queryMethods("github.cache", githubRepositoryAccess(sql)),
    ...queryMethods("github.pull_requests", githubCitations(sql)),
    ...githubDetectionStore(sql),
    ...queryMethods("github.pull_requests", projectRepositories(sql)),
    ...queryMethods("github.pull_requests", projectPrThreadLinks(sql)),
  };
}

export class GitHubStore extends Context.Service<GitHubStore, ReturnType<typeof githubStore>>()(
  "canopy/gateway/GitHubStore",
) {
  static readonly layer = (key: Buffer) =>
    Layer.effect(
      GitHubStore,
      Effect.map(SqlClient.SqlClient, (sql) => queryMethods("github.accounts", githubStore(sql, key))),
    );
}
