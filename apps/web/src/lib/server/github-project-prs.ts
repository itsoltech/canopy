import type { github, ui } from "@canopy/contracts";
import { PROJECT_PR_LIST_CAPABILITY, PROJECT_PR_LIST_V2_CAPABILITY, splitId } from "@canopy/domain/computers";
import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { messageFields, sourceStateJson, timestampJson } from "./module-list-json.ts";
import { moduleHomeJson, moduleHomeRefresh, moduleListHomes } from "./module-list-homes.ts";
import { mergeModuleList } from "./module-list-pages.ts";
import { moduleListBinding, type ModuleListSession } from "./module-list-session.ts";

type Lists = Pick<Client<typeof ui.GitHubService>, "listProjectPullRequests">;

type Computers = Pick<Client<typeof ui.ComputerService>, "getComputers">;

export type PullRequestFilters = Pick<
  github.ListProjectPullRequestsRequest,
  "projectId" | "state" | "query" | "limit" | "cursor"
> &
  Partial<
    Pick<
      github.ListProjectPullRequestsRequest,
      "involvement" | "reviewStatus" | "checksStatus" | "linkedOnly" | "repository" | "refresh" | "refreshSourceIds"
    >
  >;

export async function listProjectPullRequests(
  session: ModuleListSession,
  api: Lists,
  computers: Computers,
  filters: PullRequestFilters,
  request: AbortSignal,
  gatewayVersion?: (signal: AbortSignal) => Promise<number>,
) {
  const { projectId, state, query, limit, cursor, refresh = false, refreshSourceIds = [], ...v2Filters } = filters;
  const { involvement = "", reviewStatus = "", checksStatus = "", linkedOnly = false, repository = "" } = v2Filters;

  const requestFilters = {
    projectId,
    state,
    query,
    limit,
    involvement,
    reviewStatus,
    checksStatus,
    linkedOnly,
    repository,
  };

  const binding = moduleListBinding("pull-requests", requestFilters);
  const positions = cursor ? session.resume(binding, cursor) : undefined;
  const signal = session.signal(request);

  const requiresV2 = Boolean(
    involvement || reviewStatus || checksStatus || linkedOnly || repository || refresh || refreshSourceIds.length,
  );

  const homes = await moduleListHomes(
    (signal) => computers.getComputers({}, { signal }),
    {
      capability: PROJECT_PR_LIST_CAPABILITY,
      projectId,
      ...(requiresV2 && {
        v2: {
          capability: PROJECT_PR_LIST_V2_CAPABILITY,
          gatewayVersion: gatewayVersion?.(signal) ?? Promise.resolve(1),
        },
      }),
    },
    signal,
  );

  if (!homes.length && !positions) throw new ConnectError("Project not found.", Code.NotFound);

  const result = await mergeModuleList({
    homes,
    projectFiltered: !!projectId,
    strictHome: requiresV2 && Boolean(splitId(projectId).node),
    requiresV2,
    ...(positions && { positions }),
    timestamp: (row: github.ProjectPullRequestRow) => row.updatedAt,
    canonicalKey: (row) => `${row.repositoryName.toLowerCase()}#${row.number}`,
    read: (home, cursor, signal) =>
      api.listProjectPullRequests(
        {
          ...requestFilters,
          ...moduleHomeRefresh(home, cursor, refresh, refreshSourceIds),
          homeId: home.homeId,
          cursor,
        },
        { signal },
      ),
    limit,
    signal,
  });

  signal.throwIfAborted();
  const v2 = result.listContractVersion >= 2;

  return {
    items: result.items.map(({ value, homeId }) => ({
      ...rowJson(value),
      homeId,
    })),
    sources: result.sources.map(({ value, homeId }) => ({
      ...sourceJson(value),
      homeId,
    })),
    homes: result.homes.map(moduleHomeJson),
    nextCursor: result.next.length ? session.store(binding, result.next) : "",
    listContractVersion: result.listContractVersion,
    availableRepositories: result.availableRepositories,
    capabilities: {
      involvement: v2,
      reviewStatus: v2,
      checksStatus: v2,
      linkedOnly: v2,
      repository: v2,
      selectiveRefresh: v2,
    },
  };
}

function rowJson(message: github.ProjectPullRequestRow) {
  const { workspaces, updatedAt, requestedReviewers, ...row } = messageFields(message);

  return {
    ...row,
    workspaces: workspaces.map(messageFields),
    requestedReviewers: requestedReviewers.map(messageFields),
    ...(updatedAt && { updatedAt: timestampJson(updatedAt) }),
  };
}

function sourceJson(message: github.ProjectPullRequestSource) {
  const { status, ...source } = messageFields(message);

  return { ...source, ...(status && { status: sourceStateJson(status) }) };
}
