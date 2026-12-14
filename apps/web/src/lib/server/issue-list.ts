import { connectors, type ui } from "@canopy/contracts";
import { OWNER_ISSUE_LIST_CAPABILITY, OWNER_ISSUE_LIST_V2_CAPABILITY, splitId } from "@canopy/domain/computers";
import { Code, ConnectError, type Client } from "@connectrpc/connect";
import type { JsonBody } from "#lib/shared/http.ts";
import { encode } from "#lib/shared/wire.ts";
import { messageFields, sourceStateJson, timestampJson } from "./module-list-json.ts";
import { moduleHomeJson, moduleHomeRefresh, moduleListHomes } from "./module-list-homes.ts";
import { mergeModuleList } from "./module-list-pages.ts";
import { moduleListBinding, restartModuleList, type ModuleListSession } from "./module-list-session.ts";

type Lists = Pick<Client<typeof ui.ConnectorService>, "listIssues">;

type Computers = Pick<Client<typeof ui.ComputerService>, "getComputers">;

export type IssueListFilters = Pick<
  connectors.ListIssuesRequest,
  "projectId" | "sourceId" | "state" | "assignee" | "query" | "limit" | "cursor"
> &
  Partial<Pick<connectors.ListIssuesRequest, "author" | "provider" | "repository" | "refresh" | "refreshSourceIds">>;

export async function listIssues(
  session: ModuleListSession,
  api: Lists,
  computers: Computers,
  filters: IssueListFilters,
  request: AbortSignal,
  gatewayVersion?: (signal: AbortSignal) => Promise<number>,
) {
  const {
    projectId,
    sourceId,
    state,
    assignee,
    query,
    limit,
    cursor,
    refresh = false,
    refreshSourceIds = [],
    ...v2Filters
  } = filters;

  const { author = "", provider = "", repository = "" } = v2Filters;
  const projectNode = splitId(projectId).node;
  const sourceNode = splitId(sourceId).node;

  if (sourceId && projectNode && sourceNode !== projectNode)
    throw new ConnectError("Choose a project and source on the same computer.", Code.InvalidArgument);

  const requestFilters = { projectId, sourceId, state, assignee, query, limit, author, provider, repository };
  const binding = moduleListBinding("issues", requestFilters);
  const positions = cursor ? session.resume(binding, cursor) : undefined;
  const signal = session.signal(request);
  const requiresV2 = Boolean(author || provider || repository || refresh || refreshSourceIds.length);

  const v2 = requiresV2
    ? { capability: OWNER_ISSUE_LIST_V2_CAPABILITY, gatewayVersion: gatewayVersion?.(signal) ?? Promise.resolve(1) }
    : undefined;

  const readHomes = () =>
    moduleListHomes(
      (signal) => computers.getComputers({}, { signal }),
      { capability: OWNER_ISSUE_LIST_CAPABILITY, projectId, sourceId, ...(v2 && { v2 }) },
      signal,
    );

  const homes = await readHomes();

  if (!homes.length && !positions) throw new ConnectError("Computer not found.", Code.NotFound);

  const result = await mergeModuleList({
    homes,
    projectFiltered: !!projectId,
    strictHome: !!projectNode || !!sourceId,
    requiresV2,
    invalidateOffline: true,
    ...(positions && { positions }),
    timestamp: (row: connectors.IssueListItem) => row.updatedAt,
    canonicalKey: (row) => row.canonicalKey,
    read: (home, cursor, signal) =>
      api.listIssues(
        {
          ...requestFilters,
          includeThreads: true,
          ...moduleHomeRefresh(home, cursor, refresh, refreshSourceIds),
          homeId: home.homeId,
          cursor,
        },
        { signal },
      ),
    limit,
    signal,
  });

  const served = new Set(result.servedHomes.filter(Boolean));

  if (served.size) {
    const original = new Map(result.homes.map((home) => [home.homeId, home.viaNodeId]));

    for (const home of await readHomes())
      if (home.state === "ready" && home.viaNodeId === original.get(home.homeId)) served.delete(home.homeId);

    if (served.size) throw restartModuleList();
  }

  signal.throwIfAborted();
  const upgraded = result.listContractVersion >= 2;

  return {
    items: result.items.map(({ value, homeId }) => ({ ...issueJson(value), homeId })),
    sources: result.sources.map(({ value, homeId }) => ({ ...statusJson(value), homeId })),
    homes: result.homes.map(moduleHomeJson),
    nextCursor: result.next.length ? session.store(binding, result.next) : "",
    listContractVersion: result.listContractVersion,
    availableRepositories: result.availableRepositories,
    capabilities: { author: upgraded, provider: upgraded, repository: upgraded, selectiveRefresh: upgraded },
  } satisfies JsonBody;
}

function issueJson(message: connectors.IssueListItem) {
  const { source, otherSources, workspaces, createdAt, updatedAt, viewerIsAuthor, threadHistory, ...row } =
    messageFields(message);

  return {
    ...row,
    viewerIsAuthor: viewerIsAuthor ?? null,
    ...(threadHistory && { threadHistory: encode(connectors.IssueThreadHistorySchema, threadHistory) }),
    ...(source && { source: messageFields(source) }),
    otherSources: otherSources.map(messageFields),
    workspaces: workspaces.map((match) => {
      const { workspace, ...fields } = messageFields(match);

      return { ...fields, ...(workspace && { workspace: messageFields(workspace) }) };
    }),
    ...(createdAt && { createdAt: timestampJson(createdAt) }),
    ...(updatedAt && { updatedAt: timestampJson(updatedAt) }),
  };
}

function statusJson(message: connectors.IssueSourceStatus) {
  const { source, status, supportedFilters } = message;

  return {
    ...(source && { source: messageFields(source) }),
    ...(status && { status: sourceStateJson(status) }),
    supportedFilters,
  };
}
