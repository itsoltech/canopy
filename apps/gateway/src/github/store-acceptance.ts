import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { githubRows } from "./storage.ts";
import { projectRepositories } from "./store-project-repositories.ts";
import type { PullRequestRow } from "./store-pull-requests.ts";

export interface AcceptanceScope {
  owner: string;
  thread: string;
  pr: string;
  account: string;
  accessRevision: bigint;
  head: string;
  now: () => number;
}

export interface AcceptanceRecord {
  superseded: boolean;
  revision: bigint;
  payload: string;
  createdAt: Date;
}

interface AcceptanceRow {
  revision: bigint;
  serialized_payload: string;
  superseded: bigint;
  created_at: Date;
}

const record = (row: AcceptanceRow): AcceptanceRecord => ({
  revision: row.revision,
  payload: row.serialized_payload,
  superseded: Boolean(row.superseded),
  createdAt: row.created_at,
});

const conflict = () => new ConnectError("The acceptance criteria changed. Refresh and try again.", Code.Aborted);
const maxRevision = 9_223_372_036_854_775_807n;

export function githubAcceptance(sql: SqlClient.SqlClient) {
  const { projectPrNativeAccess } = projectRepositories(sql);

  const linked = (owner: string, thread: string, pr: string) =>
    Effect.gen(function* () {
      const [row] = yield* sql<Pick<PullRequestRow, "id" | "repository_id" | "repository_name" | "number" | "node_id">>`
        SELECT p.id,p.repository_id,p.repository_name,p.number,p.node_id
        FROM thread_pull_requests l
        JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
        JOIN github_pull_requests p ON p.owner_user_id=l.owner_user_id AND p.id=l.pull_request_id
        WHERE l.owner_user_id=${owner} AND l.thread_id=${thread} AND l.pull_request_id=${pr}
          AND l.unlinked_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL`.pipe(githubRows(sql));

      if (!row)
        return yield* Effect.fail(
          new ConnectError("Linked pull request not found. Refresh the thread.", Code.NotFound),
        );

      return row;
    });

  const verify = (scope: AcceptanceScope) =>
    Effect.gen(function* () {
      const { owner, thread, account, accessRevision, head } = scope;
      const pr = yield* linked(owner, thread, scope.pr);

      const access = yield* projectPrNativeAccess(
        owner,
        [pr.repository_name.toLowerCase()],
        new Date(scope.now() - 900_000),
      );

      if (
        !access.some(
          (row) =>
            row.account_id === account &&
            row.repository_id === pr.repository_id &&
            row.account_revision === String(accessRevision),
        )
      )
        return yield* Effect.fail(
          new ConnectError("GitHub access changed. Refresh the pull request.", Code.FailedPrecondition),
        );

      // Pagination can make a fresh summary partial. A fallback or a poll-only header marks it stale.
      const current = yield* sql`SELECT 1 FROM github_pr_cache
        WHERE owner_user_id=${owner} AND account_id=${account} AND access_revision=${accessRevision}
          AND cache_key=${`summary:${pr.repository_id}:${pr.number}`}
          AND verified_at IS NOT NULL AND expires_at>${new Date(scope.now())}
          AND coalesce(json_type(payload,'$.stale'),'false')='false'
          AND payload->>'accountId'=account_id AND payload->>'accessRevision'=CAST(access_revision AS TEXT)
          AND payload->>'$.summary.ref.id'=${pr.id} AND payload->>'$.summary.ref.nodeId'=${pr.node_id}
          AND payload->>'$.summary.ref.repositoryId'=${pr.repository_id} AND payload->>'$.summary.ref.number'=${pr.number}
          AND payload->>'$.summary.headSha'=${head}`;

      if (!head || !current.length)
        return yield* Effect.fail(
          new ConnectError(
            "Canopy couldn’t verify the latest commit. Refresh the pull request.",
            Code.FailedPrecondition,
          ),
        );
    });

  const history = ({ owner, thread, pr, account }: AcceptanceScope) =>
    sql`owner_user_id=${owner} AND thread_id=${thread} AND pull_request_id=${pr} AND account_id=${account}`;

  return {
    prAcceptanceLink: linked,
    prAcceptanceHistory: (scope: AcceptanceScope, before: bigint, limit: number) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* verify(scope);
          const cursor = before === 0n || before > maxRevision ? sql`` : sql`AND revision<${before}`;

          return yield* sql<AcceptanceRow>`
            SELECT revision,payload AS serialized_payload,created_at,NOT EXISTS (
              SELECT 1 FROM github_pr_acceptance_heads h WHERE h.owner_user_id=${scope.owner}
              AND h.thread_id=${scope.thread} AND h.pull_request_id=${scope.pr} AND h.account_id=${scope.account}
              AND h.revision=r.revision
            ) AS superseded FROM github_pr_acceptance_history r
            WHERE ${history(scope)} ${cursor} ORDER BY revision DESC LIMIT ${Math.max(0, limit)}`.pipe(
            githubRows(sql),
            Effect.map((rows): readonly AcceptanceRecord[] => rows.map(record)),
          );
        }),
      ),
    prAcceptanceAppend: (scope: AcceptanceScope, expected: bigint, payload: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* verify(scope);

          if (expected < 0n || expected >= maxRevision) return yield* Effect.fail(conflict());

          const [row] = yield* sql<AcceptanceRow>`
            INSERT INTO github_pr_acceptance_history(owner_user_id,thread_id,pull_request_id,account_id,revision,payload)
            SELECT ${scope.owner},${scope.thread},${scope.pr},${scope.account},${expected + 1n},${payload}
            WHERE CAST(${expected} AS BIGINT)=coalesce((SELECT max(revision) FROM github_pr_acceptance_history WHERE ${history(scope)}),0)
            RETURNING revision,payload AS serialized_payload,created_at,0 AS superseded`.pipe(githubRows(sql));

          if (!row) return yield* Effect.fail(conflict());

          return record(row);
        }),
      ),
  };
}
