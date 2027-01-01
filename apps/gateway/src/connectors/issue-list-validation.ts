import type { connectors } from "@canopy/contracts";
import { githubMentionTarget } from "@canopy/domain";
import type { GitHubAccounts } from "../github/accounts.ts";
import { revalidateIssueRepository } from "../github/issue-repository-identities.ts";
import { changedModuleList } from "../module-lists/snapshot.ts";
import { readSourcePages } from "../module-lists/source-pages.ts";
import { readJiraIssueSites, visibleJiraSites } from "./issue-providers/jira-list.ts";
import { withIssueReader, type IssueConnection } from "./issue-read-transport.ts";
import type { IssueScope } from "./owner-issue-sources.ts";

export interface IssueAccess {
  scope(owner: string, project: string, source: string): Promise<IssueScope>;
  threads(owner: string, project: string, page: connectors.ListIssuesResponse): Promise<void>;
  connect(owner: string, id: string): Promise<IssueConnection>;
  audit(owner: string, accountId: string, tool: string, outcome: string): Promise<void>;
}

interface StoredPage {
  sources: readonly connectors.IssueSourceStatus[];
  items: readonly connectors.IssueListItem[];
}

/** A stored row is only useful while the same upstream account can still see its repository or site. */
export async function revalidateIssuePage(
  github: GitHubAccounts,
  access: IssueAccess,
  owner: string,
  scope: IssueScope,
  page: StoredPage,
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  const siteBindings = Map.groupBy(
    page.sources.flatMap(({ source }) => (source?.provider === "atlassian" && source.tenantKey ? [source] : [])),
    (source) => source.accountId,
  );

  const nativeRepositories = new Map<string, Set<string>>();

  for (const row of page.items) {
    const url = URL.parse(row.url);
    const repository = url && githubMentionTarget(url)?.repository.toLowerCase();

    if (!repository) continue;

    for (const source of [row.source, ...row.otherSources]) {
      if (source?.kind !== "native") continue;
      const names = nativeRepositories.get(source.accountId) ?? new Set<string>();
      names.add(repository);
      nativeRepositories.set(source.accountId, names);
    }
  }

  const checks = scope.sources.flatMap((entry) => {
    const { accountId } = entry.source;
    const sites = siteBindings.get(accountId);
    const repos = nativeRepositories.get(accountId);

    if (sites)
      return [
        async () => {
          await check();
          const connection = await access.connect(owner, accountId);

          const current = await withIssueReader(
            connection,
            signal,
            check,
            (tool, outcome) => access.audit(owner, accountId, tool, outcome),
            readJiraIssueSites,
          );

          const expected = new Map(sites.map(({ tenantKey, tenantLabel }) => [tenantKey, tenantLabel]));
          const active = visibleJiraSites(current);

          if (expected.size !== active.length || active.some(([id, url]) => expected.get(id) !== url.hostname))
            throw changedModuleList();
        },
      ];

    return entry.repositories.flatMap((repo) =>
      repos?.has(repo.name)
        ? [
            async () => {
              await check();
              await revalidateIssueRepository(github, accountId, repo, signal);
            },
          ]
        : [],
    );
  });

  // Let every authorization check settle before responding so no discarded request outlives its RPC.
  const current = await readSourcePages(checks, (verify) =>
    verify().then(
      () => true,
      () => false,
    ),
  );

  if (current.includes(false)) throw changedModuleList();
}
