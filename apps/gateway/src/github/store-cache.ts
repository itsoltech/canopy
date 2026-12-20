import { projectionStore } from "./store-pr-projection.ts";
import { matchesRepositoryKey } from "./memory-cache.ts";
import { githubRows, sameJson } from "./storage.ts";
import { databaseNow, isSqlite, rowLock, secondsFromNow } from "../store/storage-sql.ts";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { AccountRow } from "./records.ts";
import { cachePayloadBytes, pruneGitHubCache } from "./prune-cache.ts";
import { Code, ConnectError } from "@connectrpc/connect";

export interface CacheRow {
  generation: bigint;
  payload: Schema.JsonObject | null;
  etag: string;
  verified_at: Date | null;
  expires_at: Date;
  lease_until: Date | null;
}

export interface StoredCacheRow extends Omit<CacheRow, "payload"> {
  serialized_payload: string | null;
}

export interface CachePayloadVersion {
  key: string;
  generation: bigint;
  payload: Schema.JsonObject;
}

export interface BudgetRow {
  used: number;
  remaining: number;
  limit_count: number;
  reset_at: Date;
  retry_at: Date;
  failures: number;
}

export interface BudgetUpdate {
  remaining?: number | undefined;
  limit?: number | undefined;
  reset?: number | undefined;
  retry?: number | undefined;
  failed: boolean;
  cost: number;
}

/** Serialize a cache fill with deletion of multiple cache rows for the same owner. */
export const lockGitHubCache = (sql: SqlClient.SqlClient, owner: string) =>
  isSqlite(sql) ? Effect.void : sql`SELECT pg_advisory_xact_lock(hashtext(${`github-cache:${owner}`}))`;

export function githubCache(sql: SqlClient.SqlClient) {
  return {
    cachePrune: (owner: string, reserve = 0) => pruneGitHubCache(sql, owner, reserve),
    // A cold list reads its last verified pages together, without taking a write lease or renewing their age.
    modulePages: (
      owner: string,
      account: string,
      revision: bigint,
      keys: string[],
      since: Date,
      catalogueAfter: Date,
    ) =>
      sql<Pick<StoredCacheRow, "serialized_payload" | "generation" | "verified_at"> & { cache_key: string }>`
        SELECT c.cache_key,CAST(c.payload AS TEXT) AS serialized_payload,c.generation,c.verified_at
        FROM github_pr_cache c JOIN github_accounts a ON a.owner_user_id=c.owner_user_id AND a.id=c.account_id
          AND a.revision=c.access_revision AND a.status='connected'
        WHERE c.owner_user_id=${owner} AND c.account_id=${account} AND c.access_revision=CAST(${revision} AS BIGINT)
          AND (a.auth_kind='pat' OR a.catalog_verified_at>${catalogueAfter})
          AND c.cache_key IN ${sql.in(keys)} AND c.payload IS NOT NULL AND c.verified_at>=${since}`.pipe(
        githubRows(sql),
      ),
    cacheRead: (row: AccountRow, key: string) => cacheRead(sql, row, key),
    cacheRevalidate: (
      row: AccountRow,
      key: string,
      lease: string,
      generation: bigint,
      fresh: { etag: string; now: number; ttl: number },
    ) =>
      sql`UPDATE github_pr_cache AS c SET etag=${fresh.etag},verified_at=${new Date(fresh.now)},
        expires_at=${new Date(fresh.now + fresh.ttl)},generation=generation+1,lease_id=NULL,lease_until=NULL
        WHERE ${currentCacheEntry(sql, row, key)} AND lease_id=${lease}
          AND generation=CAST(${generation} AS BIGINT) AND payload IS NOT NULL RETURNING cache_key`,
    cacheClaim: (row: AccountRow, key: string, lease: string) =>
      sql`INSERT INTO github_pr_cache(owner_user_id,account_id,access_revision,cache_key,lease_id,lease_until)
        VALUES (${row.owner_user_id},${row.id},CAST(${row.revision} AS BIGINT),${key},${lease},${secondsFromNow(sql, 60)})
        ON CONFLICT (owner_user_id,account_id,access_revision,cache_key) DO UPDATE
        SET lease_id=excluded.lease_id,lease_until=excluded.lease_until
        WHERE github_pr_cache.lease_until IS NULL OR github_pr_cache.lease_until<${databaseNow(sql)} RETURNING lease_id`,
    cacheFinish: (
      row: AccountRow,
      key: string,
      lease: string,
      payload: Schema.JsonObject,
      etag: string,
      now: number,
      ttl: number,
      source?: CachePayloadVersion,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* lockGitHubCache(sql, row.owner_user_id);

          // A batch may have lost access before its cached response was split into individual summaries.
          if (source) {
            const current = yield* sql`SELECT 1 FROM github_pr_cache
              WHERE owner_user_id=${row.owner_user_id} AND account_id=${row.id}
              AND access_revision=CAST(${row.revision} AS BIGINT) AND cache_key=${source.key}
              AND generation=CAST(${source.generation} AS BIGINT) AND ${sameJson(sql, sql`payload`, sql`${JSON.stringify(source.payload)}`)} ${rowLock(sql, sql`FOR SHARE`)}`;

            if (!current.length) return [];
          }

          const serialized = yield* serializeCachePayload(sql, row, key, payload);

          return yield* sql`UPDATE github_pr_cache AS c SET payload=${serialized},etag=${etag},verified_at=${new Date(now)},
        expires_at=${new Date(now + ttl)},generation=generation+1,lease_id=NULL,lease_until=NULL
        WHERE ${currentCacheEntry(sql, row, key)} AND c.lease_id=${lease} RETURNING cache_key`;
        }),
      ),
    cacheRelease: (row: AccountRow, key: string, lease: string) =>
      sql`UPDATE github_pr_cache SET lease_id=NULL,lease_until=NULL WHERE owner_user_id=${row.owner_user_id}
        AND account_id=${row.id} AND access_revision=CAST(${row.revision} AS BIGINT) AND cache_key=${key} AND lease_id=${lease}`,
    /** Lost access also drops the last known summaries this account read. */
    cacheInvalidate: (owner: string, account: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* lockGitHubCache(sql, owner);
          yield* sql`DELETE FROM github_pr_cache WHERE owner_user_id=${owner} AND account_id=${account}`;
          yield* sql`UPDATE github_pull_requests SET summary=NULL,summary_account_id=NULL
            WHERE owner_user_id=${owner} AND summary_account_id=${account}`;
        }),
      ),
    cacheInvalidateRepository: (owner: string, account: string, repositoryId: string, repositoryName?: string) =>
      invalidateRepository(sql, owner, account, repositoryId, repositoryName),
    ...apiBudgetStore(sql),
  };
}

function apiBudgetStore(sql: SqlClient.SqlClient) {
  return {
    budget: (user: string, resource: string, now: number) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO github_api_budgets(github_user_id,resource,window_at,reset_at,retry_at)
          VALUES (${user},${resource},${new Date(now)},${new Date(now + 3_600_000)},${new Date(now)}) ON CONFLICT DO NOTHING`;

        return (yield* sql<BudgetRow>`UPDATE github_api_budgets SET
          used=CASE WHEN window_at<${new Date(now - 3_600_000)} THEN 0 ELSE used END,
          window_at=CASE WHEN window_at<${new Date(now - 3_600_000)} THEN ${new Date(now)} ELSE window_at END,
          remaining=CASE WHEN reset_at<${new Date(now)} THEN limit_count ELSE remaining END
          WHERE github_user_id=${user} AND resource=${resource} RETURNING *`.pipe(githubRows(sql)))[0]!;
      }),
    budgetRecord: (user: string, resource: string, value: BudgetUpdate, now: number) =>
      sql`UPDATE github_api_budgets SET used=used+${value.cost},remaining=coalesce(${value.remaining ?? null},${isSqlite(sql) ? sql`max` : sql`greatest`}(0,remaining-${value.cost})),
        limit_count=coalesce(${value.limit ?? null},limit_count),reset_at=coalesce(${value.reset ? new Date(value.reset) : null},reset_at),
        retry_at=${new Date(value.retry ?? now)},failures=CASE WHEN ${value.failed} THEN failures+1 ELSE 0 END
        WHERE github_user_id=${user} AND resource=${resource}`,
    apiClaim: (user: string, lease: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (
            !isSqlite(sql) &&
            !(yield* sql<{
              locked: boolean;
            }>`SELECT pg_try_advisory_xact_lock(hashtext(${`github:${user}`})) AS locked`.pipe(githubRows(sql)))[0]
              ?.locked
          )
            return false;
          // An identity has at most one occupied slot, across accounts, owners and processes.
          yield* sql`UPDATE github_api_slots SET github_user_id=NULL,lease_id=NULL,lease_until=NULL WHERE lease_until<${databaseNow(sql)}`;

          if ((yield* sql`SELECT slot FROM github_api_slots WHERE github_user_id=${user}`).length) return false;

          const slot = (yield* sql<{ slot: number }>`SELECT slot FROM github_api_slots WHERE github_user_id IS NULL
          ORDER BY slot ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)} LIMIT 1`.pipe(githubRows(sql)))[0];

          if (!slot) return false;
          yield* sql`UPDATE github_api_slots SET github_user_id=${user},lease_id=${lease},lease_until=${secondsFromNow(sql, 60)}
          WHERE slot=${slot.slot}`;

          return true;
        }),
      ),
    apiRelease: (lease: string) =>
      sql`UPDATE github_api_slots SET github_user_id=NULL,lease_id=NULL,lease_until=NULL WHERE lease_id=${lease}`,
    apiRenew: (lease: string) =>
      sql`UPDATE github_api_slots SET lease_until=${secondsFromNow(sql, 60)}
      WHERE lease_id=${lease} AND lease_until>${databaseNow(sql)} RETURNING slot`,
  };
}

function currentCacheEntry(sql: SqlClient.SqlClient, row: AccountRow, key: string) {
  return sql`c.owner_user_id=${row.owner_user_id} AND c.account_id=${row.id}
    AND c.access_revision=CAST(${row.revision} AS BIGINT) AND c.cache_key=${key}
    AND EXISTS(SELECT 1 FROM github_accounts a WHERE a.owner_user_id=c.owner_user_id AND a.id=c.account_id
      AND a.status='connected' AND a.revision=c.access_revision)`;
}

/** Keep hits read-only between LRU touches. A touch rechecks access and returns the then current version. */
function cacheRead(sql: SqlClient.SqlClient, row: AccountRow, key: string) {
  const match = currentCacheEntry(sql, row, key);
  const fields = sql`generation,CAST(payload AS TEXT) AS serialized_payload,etag,verified_at,expires_at,lease_until`;

  return Effect.gen(function* () {
    const [cached] = yield* sql<StoredCacheRow & { touch: boolean | bigint }>`SELECT ${fields},
        last_read_at<=${secondsFromNow(sql, -60)} AS touch FROM github_pr_cache c WHERE ${match}`.pipe(githubRows(sql));

    if (!cached) return [];

    const { touch, ...value } = cached;

    if (!touch) return [value];

    return yield* sql<StoredCacheRow>`UPDATE github_pr_cache AS c SET last_read_at=${databaseNow(sql)}
      WHERE ${match} RETURNING ${fields}`.pipe(githubRows(sql));
  });
}

function serializeCachePayload(sql: SqlClient.SqlClient, row: AccountRow, key: string, value: Schema.JsonObject) {
  return Effect.gen(function* () {
    const storedBytes = cachePayloadBytes(sql);

    const size = (yield* sql<{
      bytes: string;
      logs: string;
    }>`SELECT CAST(coalesce(sum(${storedBytes}),0) AS TEXT) AS bytes,
        CAST(coalesce(sum(CASE WHEN cache_key LIKE 'logs:%' THEN ${storedBytes} ELSE 0 END),0) AS TEXT) AS logs
        FROM github_pr_cache WHERE owner_user_id=${row.owner_user_id}
        AND (account_id,access_revision,cache_key)<>(${row.id},CAST(${row.revision} AS BIGINT),${key})`)[0]!;

    const payload = JSON.stringify(value);

    const bytes = isSqlite(sql)
      ? Buffer.byteLength(payload)
      : (yield* sql<{ bytes: number }>`SELECT octet_length(${payload}::jsonb::text) AS bytes`)[0]!.bytes;

    if (Number(size.bytes) + bytes > 104857600 || (key.startsWith("logs:") && Number(size.logs) + bytes > 16777216))
      return yield* Effect.fail(
        new ConnectError("GitHub cache is full. Retry after older summaries expire.", Code.ResourceExhausted),
      );

    return payload;
  });
}

function invalidateRepository(
  sql: SqlClient.SqlClient,
  owner: string,
  account: string,
  repositoryId: string,
  repositoryName?: string,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* lockGitHubCache(sql, owner);

      const prs = yield* sql<{
        id: string;
        repository_name: string;
      }>`SELECT id,repository_name FROM github_pull_requests
          WHERE owner_user_id=${owner} AND repository_id=${repositoryId}`;

      const names = new Set(prs.map((pr) => pr.repository_name));

      if (repositoryName) names.add(repositoryName);

      if (!names.size) names.add("");
      const ids = new Set(prs.map((pr) => pr.id));

      const rows = yield* sql<{ cache_key: string }>`SELECT DISTINCT cache_key FROM github_pr_cache
          WHERE owner_user_id=${owner} AND account_id=${account}`;

      const keys = rows
        .map((row) => row.cache_key)
        .filter(
          (key) =>
            // Older image keys hash the PR binding and cannot be attributed to a single repository.
            /^(?:image|image-content):[a-f0-9]{64}:/.test(key) ||
            [...names].some((name) => matchesRepositoryKey(key, { repositoryId, repositoryName: name }, ids)),
        );

      for (let i = 0; i < keys.length; i += 256) {
        yield* sql`DELETE FROM github_pr_cache WHERE owner_user_id=${owner} AND account_id=${account}
            AND cache_key IN ${sql.in(keys.slice(i, i + 256))}`;
      }

      yield* sql`UPDATE github_pull_requests SET summary=NULL,summary_account_id=NULL
          WHERE owner_user_id=${owner} AND summary_account_id=${account} AND repository_id=${repositoryId}`;

      const threads = yield* sql<{ id: string }>`SELECT DISTINCT l.thread_id AS id FROM thread_pull_requests l
        JOIN github_pull_requests p ON p.owner_user_id=l.owner_user_id AND p.id=l.pull_request_id
        JOIN threads t ON t.owner_user_id=l.owner_user_id AND t.id=l.thread_id
        WHERE l.owner_user_id=${owner} AND p.repository_id=${repositoryId} AND l.unlinked_at IS NULL
          AND t.deleted_at IS NULL ORDER BY l.thread_id`;

      const { lockedProject } = projectionStore(sql);
      const changed: string[] = [];

      for (const { id } of threads) {
        if ((yield* lockedProject(owner, id)).length) changed.push(id);
      }

      return { keys, changed };
    }),
  );
}
