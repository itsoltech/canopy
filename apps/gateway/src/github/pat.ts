import { runDatabase } from "../database-runner.ts";
import { githubRows } from "./storage.ts";
import { rowLock, databaseNow } from "../store/storage-sql.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Cause, Effect, Exit } from "effect";
import { SqlClient } from "effect/sql";
import type { GitHubRuntime } from "./ports.ts";
import { ConnectorStore } from "../connectors/store.ts";
import type { AccountRow } from "./records.ts";
import type { AccountRow as ConnectorAccount } from "../connectors/records.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

export class GitHubPat {
  readonly run: <A, E>(effect: Effect.Effect<A, E, ConnectorStore | SqlClient.SqlClient>) => Promise<A>;
  constructor(
    runtime: GitHubRuntime,
    readonly owner: string,
    readonly invalidated: (account: string) => Promise<void>,
  ) {
    this.run = async (effect) => {
      const result = await runDatabase(runtime, Effect.exit(effect.pipe(queryFamily("github.accounts"), queryRpc)));

      if (Exit.isFailure(result)) throw Cause.squash(result.cause);

      return result.value;
    };
  }
  async invalidate() {
    const owner = this.owner;

    const rows = await this.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{
          id: string;
        }>`UPDATE github_accounts AS a SET status='needs_reconnect',revision=a.revision+1,updated_at=${databaseNow(sql)}
        WHERE a.owner_user_id=${owner} AND a.auth_kind='pat' AND a.status='connected' AND NOT EXISTS
        (SELECT 1 FROM connector_accounts c WHERE c.owner_user_id=a.owner_user_id AND c.id=a.connector_account_id
        AND c.revision=a.connector_revision AND c.status='connected' AND c.connector_type='github'
        AND c.auth_kind='headers' AND c.url='https://api.githubcopilot.com/mcp/') RETURNING id`;
      }),
    );

    for (const row of rows) await this.invalidated(row.id);
  }
  candidates() {
    const owner = this.owner;

    return this.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{ id: string; name: string }>`SELECT id,name FROM connector_accounts
        WHERE owner_user_id=${owner} AND connector_type='github' AND auth_kind='headers'
        AND url='https://api.githubcopilot.com/mcp/' AND status='connected' ORDER BY name,id`;
      }),
    );
  }
  async read(id: string) {
    const owner = this.owner;

    return this.run(
      ConnectorStore.use((connectors) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          // The PAT binding stores a local foreign key. A linked connector alias can identify a different row.
          const [row] = yield* sql<ConnectorAccount>`SELECT * FROM connector_accounts
            WHERE owner_user_id=${owner} AND id=${id} AND connector_type='github' AND auth_kind='headers'
              AND status='connected' AND url='https://api.githubcopilot.com/mcp/'`.pipe(githubRows(sql));

          if (!row)
            return yield* Effect.fail(
              new ConnectError("Choose a GitHub personal access token from Connectors.", Code.FailedPrecondition),
            );
          const credentials = yield* connectors.credentials(row);

          // Only an explicitly selected official GitHub connector's bearer token is eligible.
          const header = Object.entries(credentials.headers ?? {}).find(
            ([name]) => name.toLowerCase() === "authorization",
          )?.[1];

          const token = /^Bearer ([A-Za-z0-9_]+)$/i.exec(header ?? "")?.[1];

          if (!token)
            return yield* Effect.fail(
              new ConnectError("Open Connectors in Canopy to reconnect this account.", Code.FailedPrecondition),
            );

          return { token, revision: BigInt(row.revision) };
        }),
      ),
    );
  }
  save(connector: string, revision: bigint, userId: string, login: string, accountType = "User") {
    const owner = this.owner;

    return this.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const [current] = yield* sql<{ id: string }>`SELECT id FROM connector_accounts WHERE owner_user_id=${owner}
          AND id=${connector} AND revision=CAST(${revision} AS BIGINT) AND status='connected' ${rowLock(sql, sql`FOR SHARE`)}`;

            if (!current)
              return yield* Effect.fail(
                new ConnectError("The connector changed. Choose it again.", Code.FailedPrecondition),
              );

            // SAFETY: this single-row INSERT/ON CONFLICT UPDATE either returns the account or fails.
            const row =
              (yield* sql<AccountRow>`INSERT INTO github_accounts(id,owner_user_id,github_user_id,login,account_type,auth_kind,connector_account_id,connector_revision,status)
          VALUES (${Bun.randomUUIDv7()},${owner},${userId},${login},${accountType},'pat',${current.id},CAST(${revision} AS BIGINT),'connected')
          ON CONFLICT(owner_user_id,host,github_user_id) DO UPDATE SET connector_account_id=excluded.connector_account_id,
          connector_revision=excluded.connector_revision,account_type=excluded.account_type,
          auth_kind='pat',credentials=NULL,key_id=NULL,refresh_lease=NULL,refresh_lease_until=NULL,catalog_verified_at=NULL,
          login=excluded.login,status='connected',revision=github_accounts.revision+1,updated_at=${databaseNow(sql)} RETURNING *`.pipe(
                githubRows(sql),
              ))[0]!;

            yield* sql`DELETE FROM github_installations WHERE owner_user_id=${owner} AND account_id=${row.id}`;
            yield* sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id)
          VALUES (${Bun.randomUUIDv7()},${owner},'github.use_pat','github_account',${row.id})`;

            return row;
          }),
        );
      }),
    );
  }
}
