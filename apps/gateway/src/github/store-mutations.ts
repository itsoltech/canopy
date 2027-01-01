import { githubRows } from "./storage.ts";
import { databaseNow, secondsFromNow } from "../store/storage-sql.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, type Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { github } from "@canopy/contracts";
import { reviewParameters } from "./review-mutation.ts";
import { lifecycleParameters } from "./lifecycle.ts";
import { githubCreateStore } from "./store-create.ts";
import { metadataParameters } from "./metadata-mutation.ts";
import { ciParameters } from "./ci.ts";

export interface MutationRow {
  owner_user_id: string;
  request_id: string;
  account_id: string;
  pull_request_id: string | null;
  thread_id: string | null;
  repository_id: string;
  created_pr: Schema.JsonObject | null;
  existing_pr: Schema.JsonObject | null;
  client_binding: string;
  fingerprint: string;
  action: string;
  access_revision: bigint;
  mapping_revision: bigint;
  head_sha: string;
  expected_state: string;
  resource_id: string;
  path: string;
  state: string;
  confirmation_id: string;
  expires_at: Date;
  upstream_id: string;
  detail: string;
  viewer_viewed_state: string;
  parameters: ReturnType<typeof reviewParameters> &
    ReturnType<typeof lifecycleParameters> &
    ReturnType<typeof metadataParameters> &
    ReturnType<typeof ciParameters>;
}

export const uncertainDetail = "Couldn't confirm. Check on GitHub";
const missing = () => new ConnectError("Mutation not found", Code.NotFound);

export function githubMutationsStore(sql: SqlClient.SqlClient) {
  const audit = (r: MutationRow, outcome: string) =>
    sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
      VALUES (${Bun.randomUUIDv7()},${r.owner_user_id},${`github.${r.action}`},${r.pull_request_id ? "github_pull_request" : "thread"},${r.pull_request_id ?? r.thread_id},
      ${JSON.stringify({
        requestId: r.request_id,
        client: r.client_binding,
        accountId: r.account_id,
        resourceId: r.resource_id,
        path: r.path,
        headSha: r.head_sha,
        accessRevision: String(r.access_revision),
        confirmationId: r.confirmation_id,
        outcome,
        upstreamId: r.upstream_id,
        parameters: r.parameters,
      })})`;

  const get = (owner: string, id: string) =>
    sql<MutationRow>`SELECT * FROM github_mutation_receipts WHERE owner_user_id=${owner} AND request_id=${id}`.pipe(
      githubRows(sql),
    );

  return {
    ...githubCreateStore(sql, audit),
    mutationGet: (owner: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const recovered =
            yield* sql<MutationRow>`UPDATE github_mutation_receipts SET state='uncertain',detail=${uncertainDetail},updated_at=${databaseNow(sql)}
        WHERE owner_user_id=${owner} AND request_id=${id} AND state='in_flight' AND lease_until<${databaseNow(sql)} RETURNING *`.pipe(
              githubRows(sql),
            );

          if (recovered[0]) yield* audit(recovered[0], "uncertain");

          return yield* get(owner, id);
        }),
      ),
    mutationPrepare: (
      owner: string,
      client: string,
      r: github.PullRequestMutationRequest,
      fingerprint: string,
      mapping: bigint,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<MutationRow>`INSERT INTO github_mutation_receipts
          (owner_user_id,request_id,account_id,pull_request_id,client_binding,fingerprint,action,access_revision,mapping_revision,
          head_sha,expected_state,resource_id,path,confirmation_id,parameters)
          VALUES (${owner},${r.clientRequestId.toLowerCase()},${r.accountId.toLowerCase()},${r.pullRequestId.toLowerCase()},${client},${fingerprint},
          ${r.action},CAST(${r.accessRevision} AS BIGINT),CAST(${mapping} AS BIGINT),${r.headSha},${r.expectedState},${r.resourceId},${r.path},${Bun.randomUUIDv7()},${JSON.stringify({ ...reviewParameters(r), ...lifecycleParameters(r), ...metadataParameters(r), ...ciParameters(r) })})
          ON CONFLICT DO NOTHING RETURNING *`.pipe(githubRows(sql));

          if (rows[0]) yield* audit(rows[0], "prepared");

          return rows.length ? rows : yield* get(owner, r.clientRequestId);
        }),
      ),
    // The confirmation is an exact token. Concatenation drops the UUID column’s SQLite NOCASE collation.
    mutationClaim: (r: MutationRow, confirmation: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const rows =
            yield* sql<MutationRow>`UPDATE github_mutation_receipts AS m SET state='in_flight',lease_until=${secondsFromNow(sql, 60)},updated_at=${databaseNow(sql)}
        WHERE m.owner_user_id=${r.owner_user_id} AND m.request_id=${r.request_id} AND m.state='prepared'
        AND m.expires_at>${databaseNow(sql)} AND (m.action NOT IN ('delete_comment','discard_review','merge','queue','auto_merge','update_branch','set_open','set_draft','create_pr','cancel_run') OR (CAST(m.confirmation_id AS TEXT) || '')=${confirmation})
        AND (m.thread_id IS NULL OR EXISTS(SELECT 1 FROM threads t WHERE t.owner_user_id=m.owner_user_id AND t.id=m.thread_id AND t.deleted_at IS NULL))
        AND EXISTS(SELECT 1 FROM github_accounts a JOIN github_repository_accounts ra ON ra.owner_user_id=a.owner_user_id AND ra.account_id=a.id
          WHERE a.owner_user_id=m.owner_user_id AND a.id=m.account_id AND a.revision=m.access_revision AND a.status='connected'
          AND ra.revision=m.mapping_revision AND (ra.repository_id=m.repository_id OR EXISTS(SELECT 1 FROM github_pull_requests p
          WHERE p.owner_user_id=m.owner_user_id AND p.repository_id=ra.repository_id AND p.id=m.pull_request_id))) RETURNING *`.pipe(
              githubRows(sql),
            );

          if (rows[0]) yield* audit(rows[0], "in_flight");

          return rows[0];
        }),
      ),
    mutationFinish: (r: MutationRow, state: string, upstream = "", detail = "", viewed = "") =>
      sql.withTransaction(
        Effect.gen(function* () {
          const rows =
            yield* sql<MutationRow>`UPDATE github_mutation_receipts SET state=${state},upstream_id=${upstream},detail=${detail},
          viewer_viewed_state=${viewed},lease_until=NULL,updated_at=${databaseNow(sql)} WHERE owner_user_id=${r.owner_user_id}
          AND request_id=${r.request_id} AND state='in_flight' RETURNING *`.pipe(githubRows(sql));

          if (!rows[0]) return yield* Effect.fail(missing());
          yield* audit(rows[0], state);
          // Invalidate only this PR's mutable pages. Immutable patches keep their cache.
          yield* sql`UPDATE github_pr_cache SET expires_at=${databaseNow(sql)},etag='',generation=generation+1
          WHERE owner_user_id=${r.owner_user_id} AND account_id=${r.account_id}
          AND (cache_key LIKE ${`viewed:${r.pull_request_id}:%`} OR cache_key=${`pending-header:${r.pull_request_id}`}
          OR cache_key=(SELECT 'summary:'||repository_id||':'||number FROM github_pull_requests WHERE owner_user_id=${r.owner_user_id} AND id=${r.pull_request_id})
          OR cache_key LIKE (SELECT 'pending:'||repository_id||':'||number||':%' FROM github_pull_requests WHERE owner_user_id=${r.owner_user_id} AND id=${r.pull_request_id})
          OR cache_key LIKE (SELECT 'timeline:'||repository_id||':'||number||':%' FROM github_pull_requests WHERE owner_user_id=${r.owner_user_id} AND id=${r.pull_request_id})
          OR cache_key LIKE (SELECT 'reviews:'||repository_id||':'||number||':%' FROM github_pull_requests WHERE owner_user_id=${r.owner_user_id} AND id=${r.pull_request_id})
          OR (${["rerun_checks", "cancel_run"].includes(r.action)} AND (
            cache_key LIKE (SELECT 'checks:'||repository_id||':'||number||':%' FROM github_pull_requests WHERE owner_user_id=${r.owner_user_id} AND id=${r.pull_request_id})
            OR cache_key LIKE (SELECT 'jobs:'||repository_id||':'||number||':%' FROM github_pull_requests WHERE owner_user_id=${r.owner_user_id} AND id=${r.pull_request_id})
            OR cache_key LIKE (SELECT 'run:'||repository_id||':'||number||':%' FROM github_pull_requests WHERE owner_user_id=${r.owner_user_id} AND id=${r.pull_request_id}))))`;

          return rows[0];
        }),
      ),
    mutationPermission: (owner: string, account: string, repo: string) =>
      sql<{ permissions: Record<string, string> }>`
      SELECT i.permissions FROM github_installation_repositories r JOIN github_installations i USING(owner_user_id,account_id,installation_id)
      WHERE r.owner_user_id=${owner} AND r.account_id=${account} AND r.repository_id=${repo} AND NOT i.suspended`.pipe(
        githubRows(sql),
      ),
    mutationPace: (user: string, paceMs = 1_000) =>
      paceMs <= 0
        ? sql`UPDATE github_api_budgets SET last_mutation_at=${databaseNow(sql)}
            WHERE github_user_id=${user} AND resource='graphql' RETURNING github_user_id`
        : sql`UPDATE github_api_budgets SET last_mutation_at=${databaseNow(sql)}
            WHERE github_user_id=${user} AND resource='graphql' AND (last_mutation_at IS NULL OR last_mutation_at<${secondsFromNow(sql, -paceMs / 1_000)}) RETURNING github_user_id`,
    mutationDenied: (owner: string, client: string, pr: string, request: string, action: string) =>
      sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
        VALUES (${Bun.randomUUIDv7()},${owner},'github.mutation_denied',${action === "create_pr" ? "thread" : "github_pull_request"},${pr.toLowerCase()},
        ${JSON.stringify({ client, requestId: request, action, outcome: "denied" })})`,
  };
}
