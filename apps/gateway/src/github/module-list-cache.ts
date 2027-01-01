import type { GitHubClient } from "./client.ts";
import { repositoryBatchKey, type RepositoryBatch, type RepositoryBatchResult } from "./module-repository-batch.ts";

export const MODULE_PAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type SavedPage = Extract<RepositoryBatchResult, { ok: true }>;

/** Reuse the exact GraphQL slices that a live read writes. Callers hold repository fences through publication. */
export async function cachedRepositoryPages(
  client: GitHubClient,
  request: RepositoryBatch,
): Promise<(SavedPage | undefined)[]> {
  const { accountId, accessRevision, repositories, signal } = request;
  const { owner, run, http } = client.access;

  if (!repositories.length) return [];

  signal.throwIfAborted();
  const keys = repositories.map((repo) => repositoryBatchKey(request, repo));
  const since = new Date(http.now() - MODULE_PAGE_MAX_AGE_MS);

  const rows = await run((store) =>
    store.modulePages(owner, accountId, accessRevision, keys, since, new Date(http.now() - 900_000)),
  );

  signal.throwIfAborted();
  const saved = new Map(rows.map((row) => [row.cache_key, row]));

  return keys.map((key) => {
    const row = saved.get(key);

    if (!row?.verified_at) return undefined;
    const generation = BigInt(row.generation);
    const scope = `${owner}:${accountId}:${accessRevision}:${key}`;
    const payload = client.memory.read(scope, generation, row.serialized_payload);

    if (!payload) return undefined;

    return { ok: true, source: { key, generation, payload }, verifiedAt: +new Date(row.verified_at) };
  });
}
