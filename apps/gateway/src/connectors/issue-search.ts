import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { exactTrackerMatch, issueTrackerName, parseIssueUrl } from "@canopy/domain";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { githubName } from "../github/discovery.ts";
import { searchGitHubMentions } from "../github/issue-mentions.ts";
import type { GitHubAccounts } from "../github/index.ts";
import { Invalid } from "../store/errors.ts";
import type { IssueAccount } from "./issue-access.ts";
import { searchProviderIssues } from "./issue-providers.ts";
import type { ConnectorsRuntime } from "./runtime.ts";

import { withIssueReader, type IssueConnection } from "./issue-read-transport.ts";

type ConnectAccount = (accountId: string) => Promise<IssueConnection>;

const githubUrlKey = (url: string) => url.toLowerCase().replace(/\/$/, "");

interface SearchContext {
  connect: ConnectAccount;
  query: string;
  includePullRequests: boolean;
  repository: string;
  limit: number;
  signal: AbortSignal;
  granted(account: IssueAccount): Promise<boolean>;
  audit(account: IssueAccount, tool: string, outcome: string): Promise<void>;
}

async function searchAccount(context: SearchContext, account: IssueAccount) {
  const { query, repository, limit, signal } = context;
  signal.throwIfAborted();
  const connection = await context.connect(account.id);

  if (String(connection.row.revision) !== account.revision || !(await context.granted(account)))
    throw new Error("Issue account changed");

  const check = async () => {
    if (!(await context.granted(account))) throw new Error("Issue account changed");
  };

  return withIssueReader(
    connection,
    signal,
    check,
    (name, outcome) => context.audit(account, name, outcome),
    async ({ call }) => {
      let warning = "";

      const hits = await searchProviderIssues(account.provider, query, call, {
        repository,
        limit,
        includePullRequests: context.includePullRequests,
        onPartialFailure: (kind) => {
          warning = `Could not search GitHub ${kind} with ${account.name}. Check the connection or try again.`;
        },
      });

      const issues = hits.map((issue) =>
        create(ui.IssueSearchMatchSchema, {
          ...issue,
          accountId: account.id,
          accountLabel: account.name,
          provider: account.provider,
        }),
      );

      return { issues, warning };
    },
    false,
  );
}

function searchConnectors(accounts: readonly IssueAccount[], context: SearchContext) {
  return Effect.runPromise(
    Effect.forEach(
      accounts,
      (account) =>
        Effect.promise(async () => {
          try {
            return { account, ...(await searchAccount(context, account)) };
          } catch {
            return {
              account,
              issues: [],
              warning: `Could not search ${issueTrackerName(account.provider)} · ${account.name}. Check the connection or try again.`,
            };
          }
        }),
      { concurrency: 4 },
    ),
  );
}

export async function searchIssues(
  runtime: Pick<ConnectorsRuntime, "run">,
  connect: ConnectAccount,
  github: GitHubAccounts,
  request: ui.SearchIssuesRequest,
  callerSignal: AbortSignal,
) {
  const owner = github.owner;
  const query = request.query.trim();

  if (query.length > 256 && !parseIssueUrl(query)) throw new Invalid("Use a search of 256 characters or fewer");
  const read = () => runtime.run((store) => store.issueSources(owner, request.scope));
  const { accounts, placement } = await read();
  const repository = githubName(placement.git_origin);
  const limit = Math.min(request.limit || 20, 50);
  const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(25_000)]);
  const response = create(ui.SearchIssuesResponseSchema);

  if (!repository && !accounts.length) return response;

  const [native, pages] = await Promise.all([
    searchGitHubMentions(github, repository, query, request.includePullRequests, limit, signal),
    searchConnectors(accounts, {
      connect,
      query,
      includePullRequests: request.includePullRequests,
      limit,
      signal,
      repository,
      audit: async (account, tool, outcome) => {
        await runtime.run((store) =>
          store.audit(
            {
              userId: owner,
              workerId: placement.worker_id,
              accountId: account.id,
              ...(request.scope?.threadId && { threadId: request.scope.threadId }),
            },
            tool,
            outcome,
          ),
        );
      },
      granted: async (account) =>
        (await read()).accounts.some((a) => a.id === account.id && a.revision === account.revision),
    }),
  ]);

  if (callerSignal.aborted) throw new ConnectError("Issue search cancelled", Code.Canceled);
  // Access or the workspace origin can change while another source is still sending its response.
  const current = await read();
  const matches: { rank: number; issue: ui.IssueSearchMatch }[] = [];
  const nativeUrls = new Set<string>();

  if (repository === githubName(current.placement.git_origin) && (!native.isCurrent || (await native.isCurrent()))) {
    response.connectedSources = native.connectedSources;
    response.warnings.push(...native.warnings);

    native.issues.forEach((issue, rank) => {
      nativeUrls.add(githubUrlKey(issue.url));
      matches.push({ issue, rank: exactTrackerMatch(issue, query) ? -1 : rank });
    });
  }

  for (const { account, issues, warning } of pages) {
    if (!current.accounts.some((a) => a.id === account.id && a.revision === account.revision)) continue;
    response.connectedSources++;

    if (warning) response.warnings.push(warning);

    issues.forEach((issue, rank) => {
      if (issue.provider === "github" && nativeUrls.has(githubUrlKey(issue.url))) return;
      matches.push({ issue, rank: exactTrackerMatch(issue, query) ? -1 : rank });
    });
  }

  response.issues = matches
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((m) => m.issue);

  return response;
}
