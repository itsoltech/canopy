import type { GatewayCore } from "./core.ts";
import { OwnerIssueList, type OwnerIssueListOptions } from "../connectors/issue-list.ts";
import { issueThreadHistory } from "../connectors/issue-thread-history.ts";
import { ownerIssueScope, type IssueScope } from "../connectors/owner-issue-sources.ts";
import { coreState } from "./core-context.ts";

/** The owner's Issues view can include accounts without project access. A project read
 * must exclude those accounts before any outbound call, including on revalidation. */
function projectIssueScope(scope: IssueScope, project: string): IssueScope {
  if (!project || !scope.workspaces.length) return { ...scope, sources: [] };

  const sources = scope.sources.flatMap((entry) => {
    if (entry.source.kind !== "native") return entry.grantedProjects.includes(project) ? [entry] : [];

    const repositories = entry.repositories.filter(({ name }) =>
      scope.workspaces.some(
        ({ githubAccountId, repository }) => githubAccountId === entry.source.accountId && repository === name,
      ),
    );

    return repositories.length ? [{ ...entry, repositories }] : [];
  });

  return { ...scope, sources };
}

/** Each coordinator owns its cache and in-flight reads. */
export function createOwnerIssueList(core: GatewayCore, options?: OwnerIssueListOptions & { projectOnly?: boolean }) {
  return new OwnerIssueList(
    {
      scope: async (owner, project, source) => {
        const scope = await core[coreState].actions.run(ownerIssueScope(owner, project, source));

        return options?.projectOnly ? projectIssueScope(scope, project) : scope;
      },
      threads: (owner, project, page) =>
        core[coreState].actions.run(issueThreadHistory(owner, project, page, core.github.accounts.http.now())),
      connect: (owner, id) => core.connectors.connectReadAccount(owner, id),
      audit: async (userId, accountId, tool, outcome) => {
        await core.connectors.run((store) => store.audit({ userId, accountId }, tool, outcome));
      },
    },
    core.github.accounts,
    options,
  );
}
