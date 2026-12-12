import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import { actorUserId } from "./actor.ts";
import { githubFailure, repositoryPullRequests } from "../github/index.ts";
import { syncPullRequestAcceptance } from "../github/acceptance.ts";
import { projectPrList } from "../github/project-pr-list.ts";
import { resolveProjectPr } from "../github/resolve-project-pr.ts";
import { moduleListAudience } from "../module-lists/audience.ts";
import type { GatewayCore } from "../core/core.ts";
import type { UiHandlers } from "./ui-service.ts";

async function guard<A>(use: () => Promise<A>) {
  try {
    return await use();
  } catch (cause) {
    throw githubFailure(cause);
  }
}

export function pullRequestHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "getGitHubRepositoryAccount"
  | "setGitHubRepositoryAccount"
  | "listThreadPullRequests"
  | "listRepositoryPullRequests"
  | "listProjectPullRequests"
  | "resolveProjectPullRequest"
  | "linkThreadPullRequest"
  | "unlinkThreadPullRequest"
  | "syncPullRequestAcceptance"
  | "getPullRequest"
  | "refreshPullRequest"
> {
  const prs = core.github.accounts.prs;

  const connect = core.connectors.connectReadAccount.bind(core.connectors);
  const projectPRs = projectPrList(prs, connect);

  const owner = (context: HandlerContext) => {
    const id = actorUserId(core, context);

    if (id !== prs.accounts.owner) throw new ConnectError("Project not found.", Code.NotFound);

    return id;
  };

  return {
    listProjectPullRequests: (request, context) =>
      guard(async () => {
        try {
          return await projectPRs.list(
            owner(context),
            () => moduleListAudience(core.computers?.store, context),
            request,
            context.signal,
          );
        } catch (cause) {
          if (context.signal.aborted) throw ConnectError.from(context.signal.reason, Code.Canceled);
          throw cause;
        }
      }),
    resolveProjectPullRequest: (r, context) =>
      guard(() => resolveProjectPr(prs, connect, owner(context), r, context.signal)),
    listRepositoryPullRequests: (r) => guard(() => repositoryPullRequests(prs, r)),
    getGitHubRepositoryAccount: (r) => guard(() => prs.repositories.get(r.repositoryName)),
    setGitHubRepositoryAccount: (r) => guard(() => prs.repositories.set(r)),
    listThreadPullRequests: (r) => guard(() => core.github.listThreadPullRequests(r)),
    linkThreadPullRequest: (r) => guard(() => prs.link(r)),
    unlinkThreadPullRequest: (r) => guard(() => prs.unlink(r)),
    syncPullRequestAcceptance: (r, context) =>
      guard(() => syncPullRequestAcceptance(prs, owner(context), r, context.signal)),
    getPullRequest: (r) => guard(() => prs.get(r.pullRequestId, r.refresh)),
    refreshPullRequest: (r) => guard(() => prs.get(r.pullRequestId, true)),
  };
}
