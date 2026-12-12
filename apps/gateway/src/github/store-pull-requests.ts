import { projectionStore } from "./store-pr-projection.ts";
import { githubRows, sameJson } from "./storage.ts";
import { rowLock, databaseNow } from "../store/storage-sql.ts";
import { unlinkAutomaticPrWatch, watchNewPullRequestLink } from "../store/automatic-pr-watches.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "../store/module-access.ts";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { AccountRow } from "./records.ts";
import { lockGitHubCache } from "./store-cache.ts";
import { githubPrList } from "./store-pr-list.ts";
import { githubPrSummaries } from "./store-pr-summary.ts";

export interface RepositoryAccountRow {
  repository_id: string;
  repository_name: string;
  account_id: string;
  revision: bigint;
}

export interface PullRequestRow {
  id: string;
  repository_id: string;
  repository_name: string;
  number: number;
  node_id: string;
  reviewed_sha: string;
  refresh_detail: string;
  refreshed_at: Date | null;
}

export interface DetectionEvidence {
  repository: string;
  ref: string;
  sha: string;
  context: bigint;
  lease: string;
  kind: "branch" | "tool_output";
}

export interface AgentLinkEvidence {
  kind: "agent_tool";
}

export type PullRequestLinkEvidence = DetectionEvidence | AgentLinkEvidence;

const conflict = () => new ConnectError("Pull requests changed. Refresh, then retry.", Code.Aborted);
const missing = () => new ConnectError("Pull request or thread not found", Code.NotFound);

export function githubPullRequests(sql: SqlClient.SqlClient) {
  const { thread, project, linked, lockedProject } = projectionStore(sql);

  return {
    prThread: thread,
    prLinkedThreads: linked,
    prNewestSummaryChanged: (owner: string, id: string) =>
      sql<{ id: string }>`
      SELECT t.id FROM threads t JOIN github_pr_projection_summaries s
        ON s.owner_user_id=t.owner_user_id AND CAST(s.id AS TEXT)=(t.newest_pull_request->'ref'->>'id')
      WHERE t.owner_user_id=${owner} AND t.id=${id} AND t.deleted_at IS NULL
        AND NOT ${sameJson(sql, sql`t.newest_pull_request`, sql`s.summary`)}`,
    prProject: lockedProject,
    repositoryAccount: (owner: string, name: string) =>
      sql<RepositoryAccountRow>`SELECT * FROM github_repository_accounts
      WHERE owner_user_id=${owner} AND lower(repository_name)=lower(${name})`.pipe(githubRows(sql)),
    repositoryInstalled: (
      owner: string,
      account: string,
      repo: string,
    ) => sql`SELECT r.repository_id FROM github_installation_repositories r
      JOIN github_installations i USING(owner_user_id,account_id,installation_id) WHERE r.owner_user_id=${owner}
      AND r.account_id=${account} AND r.repository_id=${repo} AND NOT i.suspended`,
    repositoryChoose: (row: AccountRow, repo: string, name: string, expected: bigint) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const active = yield* sql`SELECT id FROM github_accounts WHERE owner_user_id=${row.owner_user_id}
        AND id=${row.id} AND revision=CAST(${row.revision} AS BIGINT) AND status='connected' ${rowLock(sql)}`;

          if (!active.length) return yield* Effect.fail(missing());

          const result =
            yield* sql<RepositoryAccountRow>`INSERT INTO github_repository_accounts(owner_user_id,repository_id,repository_name,account_id)
        SELECT ${row.owner_user_id},${repo},${name},${row.id} WHERE CAST(${expected} AS BIGINT)=0
          OR EXISTS(SELECT 1 FROM github_repository_accounts WHERE owner_user_id=${row.owner_user_id} AND repository_id=${repo})
        ON CONFLICT(owner_user_id,repository_id) DO UPDATE SET account_id=excluded.account_id,repository_name=excluded.repository_name,revision=github_repository_accounts.revision+1
        WHERE github_repository_accounts.revision=CAST(${expected} AS BIGINT) RETURNING *`.pipe(githubRows(sql));

          if (!result[0]) return yield* Effect.fail(conflict());
          yield* lockGitHubCache(sql, row.owner_user_id);
          yield* sql`DELETE FROM github_pr_cache WHERE owner_user_id=${row.owner_user_id}
        AND account_id<>${row.id} AND cache_key LIKE ${`%:${repo}:%`}`;
          yield* sql`UPDATE github_pull_requests SET summary=NULL,summary_account_id=NULL
        WHERE owner_user_id=${row.owner_user_id} AND repository_id=${repo} AND summary_account_id<>${row.id}`;
          // The account can change while two accounts expose identical small summaries.
          yield* sql`UPDATE threads SET pull_request_revision=pull_request_revision+1
            WHERE owner_user_id=${row.owner_user_id} AND id IN (
              SELECT l.thread_id FROM thread_pull_requests l JOIN github_pull_requests p
              ON p.owner_user_id=l.owner_user_id AND p.id=l.pull_request_id
              WHERE l.owner_user_id=${row.owner_user_id} AND p.repository_id=${repo} AND l.unlinked_at IS NULL)`;

          return result[0];
        }),
      ),
    prOwned: (owner: string, id: string) =>
      Effect.gen(function* () {
        const row =
          (yield* sql<PullRequestRow>`SELECT * FROM github_pull_requests WHERE owner_user_id=${owner} AND id=${id}`.pipe(
            githubRows(sql),
          ))[0];

        if (!row) return yield* Effect.fail(missing());

        return row;
      }),
    prSave: (owner: string, ref: github.PullRequestRef, createdAt: Date) =>
      sql<PullRequestRow>`INSERT INTO github_pull_requests(id,owner_user_id,repository_id,repository_name,number,node_id,created_at)
      VALUES (${Bun.randomUUIDv7()},${owner},${ref.repositoryId},${ref.repositoryName},${ref.number},${ref.nodeId},${createdAt})
      ON CONFLICT(owner_user_id,host,repository_id,number) DO UPDATE SET repository_name=excluded.repository_name,node_id=excluded.node_id RETURNING *`.pipe(
        githubRows(sql),
      ),
    prMarkReviewed: markReviewed(sql),
    prLink: (
      owner: string,
      id: string,
      pr: string,
      expected: bigint,
      source: "manual" | "auto" = "manual",
      snapshot?: github.PullRequestSnapshot,
      evidence?: PullRequestLinkEvidence,
    ) => linkPullRequest(sql, owner, id, pr, expected, source, snapshot, evidence),
    prLinkState: (owner: string, id: string, pr: string) =>
      sql<{ unlinked_at: Date | null }>`
      SELECT unlinked_at FROM thread_pull_requests
      WHERE owner_user_id=${owner} AND thread_id=${id} AND pull_request_id=${pr}`.pipe(githubRows(sql)),
    prUnlink: (owner: string, id: string, pr: string, expected: bigint) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const current = yield* thread(owner, id, true);

          if (BigInt(current.pull_request_revision) !== expected) return yield* Effect.fail(conflict());

          const row =
            yield* sql`UPDATE thread_pull_requests SET unlinked_at=${databaseNow(sql)} WHERE owner_user_id=${owner}
        AND thread_id=${id} AND pull_request_id=${pr} RETURNING pull_request_id`;

          if (!row.length) return yield* Effect.fail(missing());
          yield* unlinkAutomaticPrWatch(sql, owner, id, pr);
          yield* project(owner, id);
        }),
      ),
    prThreads: (owner: string, repo?: string) =>
      sql<{
        id: string;
      }>`SELECT DISTINCT l.thread_id AS id FROM thread_pull_requests l
      JOIN github_pull_requests p ON p.owner_user_id=l.owner_user_id AND p.id=l.pull_request_id WHERE l.owner_user_id=${owner}
      AND l.unlinked_at IS NULL AND (CAST(${repo ?? null} AS TEXT) IS NULL OR p.repository_id=${repo ?? null})`,
    ...githubPrList(sql),
    ...githubPrSummaries(sql),
  };
}

function markReviewed(sql: SqlClient.SqlClient) {
  return (
    owner: string,
    pr: PullRequestRow,
    row: AccountRow,
    mappingRevision: bigint,
    expected: string,
    head: string,
    base: string,
  ) =>
    Effect.gen(function* () {
      // The forced read updates the cache even when a partial snapshot leaves the last known summary behind.
      const updated = yield* sql`UPDATE github_pull_requests AS p SET reviewed_sha=${head}
          WHERE p.owner_user_id=${owner} AND p.id=${pr.id} AND p.host=${row.host}
            AND p.repository_id=${pr.repository_id} AND p.number=${pr.number} AND p.node_id=${pr.node_id}
            AND p.reviewed_sha=${expected} AND EXISTS (
              SELECT 1 FROM github_repository_accounts r JOIN github_accounts a
                ON a.owner_user_id=r.owner_user_id AND a.id=r.account_id
              JOIN github_pr_cache c ON c.owner_user_id=a.owner_user_id AND c.account_id=a.id
                AND c.access_revision=a.revision AND c.cache_key='summary:'||p.repository_id||':'||p.number
              WHERE r.owner_user_id=p.owner_user_id AND r.repository_id=p.repository_id
                AND r.revision=CAST(${mappingRevision} AS BIGINT) AND a.id=${row.id}
                AND a.status='connected' AND a.revision=CAST(${row.revision} AS BIGINT)
                AND c.payload->'summary'->>'headSha'=${head} AND c.payload->>'baseSha'=${base}) RETURNING id`;

      if (!updated.length) return yield* Effect.fail(conflict());
    });
}

function linkPullRequest(
  sql: SqlClient.SqlClient,
  owner: string,
  id: string,
  pr: string,
  expected: bigint,
  source: "manual" | "auto",
  snapshot?: github.PullRequestSnapshot,
  evidence?: PullRequestLinkEvidence,
) {
  const { thread, project } = projectionStore(sql);

  return sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* lockedOwnerModule(sql, owner, "threads")))
        return yield* Effect.fail(new ConnectError(moduleDisabledMessage("threads"), Code.FailedPrecondition));
      const current = yield* thread(owner, id, true);

      if (BigInt(current.pull_request_revision) !== expected) return yield* Effect.fail(conflict());

      const detection = evidence?.kind === "agent_tool" ? undefined : evidence;

      if (detection) {
        const valid = yield* sql`SELECT 1 FROM github_detection_jobs WHERE owner_user_id=${owner}
          AND thread_id=${id} AND lease_id=${detection.lease} AND lease_until>${databaseNow(sql)}`;

        if (!valid.length) return yield* Effect.fail(conflict());
      }

      if (snapshot) {
        const access = yield* sql`SELECT a.id FROM github_accounts a JOIN github_repository_accounts r
        ON r.owner_user_id=a.owner_user_id AND r.account_id=a.id WHERE a.owner_user_id=${owner}
        AND a.id=${snapshot.accountId} AND a.revision=CAST(${snapshot.accessRevision} AS BIGINT) AND a.status='connected'
        AND r.repository_id=${snapshot.summary?.ref?.repositoryId ?? ""} ${rowLock(sql, sql`FOR SHARE OF a,r`)}`;

        if (!access.length) return yield* Effect.fail(conflict());
      }

      const linked =
        yield* sql`INSERT INTO thread_pull_requests(owner_user_id,thread_id,pull_request_id,source,evidence,head_repository_id,head_ref,head_oid,context_id)
      VALUES (${owner},${current.id},${pr},${source},${evidence?.kind ?? (source === "manual" ? "manual" : "branch")},${detection?.repository ?? ""},${detection?.ref ?? ""},${detection?.sha ?? ""},CAST(${detection?.context ?? null} AS BIGINT))
      ON CONFLICT(owner_user_id,thread_id,pull_request_id) DO UPDATE SET unlinked_at=NULL,last_seen_at=${databaseNow(sql)},
        source=CASE WHEN thread_pull_requests.source='manual' THEN 'manual' ELSE excluded.source END
      WHERE ${source === "manual" && evidence?.kind !== "agent_tool"} OR thread_pull_requests.unlinked_at IS NULL RETURNING pull_request_id`;

      if (linked.length) {
        yield* watchNewPullRequestLink(
          sql,
          owner,
          current.id,
          pr,
          snapshot?.summary?.state,
          snapshot?.summary?.headSha ?? "",
        );
        yield* project(owner, id, pr);
      }

      return linked.length > 0;
    }),
  );
}
