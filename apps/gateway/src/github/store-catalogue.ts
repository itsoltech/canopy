import { githubRows } from "./storage.ts";
import { rowLock } from "../store/storage-sql.ts";
import { Array, Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { AccountRow } from "./records.ts";
import type { Installation, Repository } from "./schemas.ts";
import { lockGitHubCache } from "./store-cache.ts";

export interface InstallationRow {
  installation_id: string;
  login: string;
  account_type: string;
  repository_selection: string;
  permissions: Record<string, string>;
  suspended: boolean;
  verified_at: Date;
}

export interface RepositoryRow {
  repository_id: string;
  full_name: string;
  private: boolean;
  permissions: Record<string, boolean>;
}

export function githubCatalogue(sql: SqlClient.SqlClient) {
  return {
    catalogueCounts: (owner: string, account: string) =>
      sql<{ installations: number; repositories: number }>`SELECT
        (SELECT CAST(count(*) AS INTEGER) FROM github_installations WHERE owner_user_id=${owner} AND account_id=${account}) AS installations,
        (SELECT CAST(count(*) AS INTEGER) FROM github_installation_repositories WHERE owner_user_id=${owner} AND account_id=${account}) AS repositories`.pipe(
        githubRows(sql),
      ),
    repositoryCount: (owner: string, account: string, installation: string) =>
      sql<{ total: number }>`SELECT CAST(count(*) AS INTEGER) AS total FROM github_installation_repositories
        WHERE owner_user_id=${owner} AND account_id=${account} AND installation_id=${installation}`.pipe(
        githubRows(sql),
      ),
    saveCatalogue: (
      row: AccountRow,
      catalogue: readonly { installation: Installation; repos: readonly Repository[] }[],
      now: number,
      fingerprint: string,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const owned = yield* sql<{
            catalog_fingerprint: string;
          }>`SELECT catalog_fingerprint FROM github_accounts WHERE owner_user_id=${row.owner_user_id}
          AND id=${row.id} AND status='connected' AND revision=CAST(${row.revision} AS BIGINT) ${rowLock(sql)}`;

          if (!owned[0]) return undefined;
          const changed = owned[0].catalog_fingerprint !== fingerprint;
          yield* sql`DELETE FROM github_installations WHERE owner_user_id=${row.owner_user_id} AND account_id=${row.id}`;

          for (const { installation: i, repos } of catalogue) {
            yield* sql`INSERT INTO github_installations
            (owner_user_id,account_id,installation_id,login,account_type,repository_selection,permissions,suspended,verified_at)
            VALUES (${row.owner_user_id},${row.id},${String(i.id)},${i.account.login},${i.account.type},
            ${i.repository_selection},${JSON.stringify(i.permissions)},${i.suspended_at !== null},${new Date(now)})`;

            // Bulk INSERT keeps large catalogues off a per-repository SQL round-trip path.
            const values = repos.map((r) => ({
              owner_user_id: row.owner_user_id,
              account_id: row.id,
              installation_id: String(i.id),
              repository_id: String(r.id),
              full_name: r.full_name,
              private: r.private,
              permissions: JSON.stringify(r.permissions ?? {}),
              verified_at: new Date(now),
            }));

            if (Array.isArrayNonEmpty(values))
              yield* sql`INSERT INTO github_installation_repositories ${sql.insert(values)}`;
          }

          yield* sql`UPDATE github_accounts SET catalog_verified_at=${new Date(now)},catalog_fingerprint=${fingerprint},
            revision=revision+${changed ? 1 : 0}
            WHERE owner_user_id=${row.owner_user_id} AND id=${row.id}`;

          if (changed) {
            yield* lockGitHubCache(sql, row.owner_user_id);
            yield* sql`DELETE FROM github_pr_cache WHERE owner_user_id=${row.owner_user_id} AND account_id=${row.id}`;
          }

          return { changed };
        }),
      ),
    installations: (owner: string, account: string, page: number) =>
      sql<InstallationRow>`SELECT * FROM github_installations WHERE owner_user_id=${owner}
        AND account_id=${account} ORDER BY login,installation_id LIMIT 51 OFFSET ${page * 50}`.pipe(githubRows(sql)),
    repositories: (owner: string, account: string, installation: string, page: number) =>
      sql<RepositoryRow>`SELECT * FROM github_installation_repositories WHERE owner_user_id=${owner}
        AND account_id=${account} AND installation_id=${installation} ORDER BY full_name,repository_id LIMIT 51 OFFSET ${page * 50}`.pipe(
        githubRows(sql),
      ),
  };
}
