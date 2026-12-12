import { changedModuleList } from "../module-lists/snapshot.ts";
import type { IssueRepository } from "../github/issue-repository-identities.ts";
import type { GitHubMemoryCache } from "../github/memory-cache.ts";
import { diagnostic } from "../module-lists/diagnostics.ts";
import type { SourceCollectionKey } from "../module-lists/source-collections.ts";
import type { IssuePage } from "./issue-providers/list-common.ts";

type Capture = ReturnType<GitHubMemoryCache["capture"]>;

/**
 * The repository access generations a native Issues read depends on. A denial that any GitHub read finds for one
 * of these repositories, Issues or pull requests, moves its generation and makes the fence stale for it.
 */
export class RepositoryFence {
  readonly #captures: { repo: IssueRepository; capture: Capture }[];
  #released = false;

  constructor(memory: GitHubMemoryCache, owner: string, account: string, repositories: readonly IssueRepository[]) {
    this.#captures = repositories.flatMap((repo) =>
      repo.id
        ? [{ repo, capture: memory.capture(owner, account, { repositoryId: repo.id, repositoryName: repo.name }) }]
        : [],
    );
  }

  current() {
    return !this.#released && this.#captures.every(({ capture }) => capture.current());
  }

  /** Repositories whose access changed since the fence was taken. */
  stale(): IssueRepository[] {
    return this.#captures.flatMap(({ repo, capture }) => (capture.current() ? [] : [repo]));
  }

  release() {
    if (this.#released) return;
    this.#released = true;

    for (const { capture } of this.#captures) capture.release();
  }
}

/**
 * Drops the rows of repositories whose access changed during the read. Each one reports that its access needs
 * verifying again unless the read itself already reported why it was denied.
 */
export function withoutRepositories(pages: readonly IssuePage[], stale: readonly IssueRepository[]): IssuePage[] {
  if (!stale.length) return [...pages];
  const ids = new Set(stale.map((repo) => repo.id));
  const names = new Set(stale.map((repo) => repo.name.toLowerCase()));
  const reported = new Set(pages.flatMap((page) => page.diagnostics ?? []).map((note) => note.subject.toLowerCase()));

  const notes = stale.flatMap((repo) =>
    reported.has(repo.name.toLowerCase()) ? [] : [diagnostic("catalogue_unverified", { subject: repo.name })],
  );

  return pages.map((page, index) => {
    const items = page.items.filter(
      (row) => !ids.has(row.repositoryId ?? "") && !names.has((row.repositoryName ?? "").toLowerCase()),
    );

    const added = index === 0 ? notes : [];
    const diagnostics = [...(page.diagnostics ?? []), ...added];
    const narrowed = items.length < page.items.length || added.length > 0;

    return {
      ...page,
      items,
      state: page.state === "ready" && narrowed ? "partial" : page.state,
      ...(diagnostics.length && { diagnostics }),
    };
  });
}

/**
 * The fences of cached native collections, by collection id. A collection is served only while its fence is
 * current. Bounded: past `limit` the oldest fences are released and their collections must be evicted.
 */
export class CollectionFences {
  readonly #held = new Map<string, { fence: RepositoryFence; key: SourceCollectionKey }>();

  constructor(readonly limit = 1_024) {}

  /** Keeps the fence of a stored collection and returns the keys of collections that lost theirs. */
  hold(id: string, key: SourceCollectionKey, fence: RepositoryFence): SourceCollectionKey[] {
    this.drop(id);
    this.#held.set(id, { fence, key });
    const dropped: SourceCollectionKey[] = [];

    for (const [oldest, entry] of this.#held) {
      if (this.#held.size <= this.limit) break;
      entry.fence.release();
      this.#held.delete(oldest);
      dropped.push(entry.key);
    }

    return dropped;
  }

  /** Whether every repository of the collection kept its access since it was read; false without a fence. */
  current(id: string): boolean {
    const held = this.#held.get(id);

    return !!held && held.fence.current();
  }

  drop(id: string) {
    this.#held.get(id)?.fence.release();
    this.#held.delete(id);
  }

  dispose() {
    for (const { fence } of this.#held.values()) fence.release();
    this.#held.clear();
  }
}

/** Hold a read fence across the SQLite lookup and the final inventory check, including other sources' waits. */
export class SavedIssueFences {
  readonly #held: RepositoryFence[] = [];
  #disposed = false;

  hold(fence: RepositoryFence) {
    if (this.#disposed) fence.release();
    else this.#held.push(fence);
  }

  check() {
    if (this.#held.some((fence) => !fence.current())) throw changedModuleList();
  }

  [Symbol.dispose]() {
    this.#disposed = true;

    for (const fence of this.#held) fence.release();
  }
}
