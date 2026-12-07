import type { connectors, ui } from "@canopy/contracts";
import { OWNER_ISSUE_LIST_CAPABILITY, splitId } from "@canopy/domain/computers";
import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { messageFields, timestampJson } from "./module-list-json.ts";
import { moduleListHomes } from "./module-list-homes.ts";
import { mergeModuleList } from "./module-list-pages.ts";
import { restartModuleList, type ModuleListSession } from "./module-list-session.ts";

type Lists = Pick<Client<typeof ui.ConnectorService>, "listIssues">;

type Computers = Pick<Client<typeof ui.ComputerService>, "getComputers">;

export type IssueListFilters = Omit<connectors.ListIssuesRequest, "$typeName" | "$unknown" | "homeId">;

export async function listIssues(
  session: ModuleListSession,
  api: Lists,
  computers: Computers,
  filters: IssueListFilters,
  request: AbortSignal,
) {
  const { projectId, sourceId, state, assignee, query, limit, cursor } = filters;
  const projectNode = splitId(projectId).node;
  const sourceNode = splitId(sourceId).node;

  if (sourceId && projectNode && sourceNode !== projectNode)
    throw new ConnectError("Choose a project and source on the same computer.", Code.InvalidArgument);

  const binding = JSON.stringify(["issues", projectId, sourceId, state, assignee, query, limit]);
  const positions = cursor ? session.resume(binding, cursor) : undefined;
  const signal = session.signal(request);

  const readHomes = () =>
    moduleListHomes(
      (signal) => computers.getComputers({}, { signal }),
      OWNER_ISSUE_LIST_CAPABILITY,
      projectId,
      signal,
      sourceId,
    );

  const homes = await readHomes();

  if (!homes.length && !positions) throw new ConnectError("Computer not found.", Code.NotFound);

  const result = await mergeModuleList({
    homes,
    projectFiltered: !!projectId,
    strictHome: !!projectNode || !!sourceId,
    invalidateOffline: true,
    ...(positions && { positions }),
    timestamp: (row: connectors.IssueListItem) => row.updatedAt,
    canonicalKey: (row) => row.canonicalKey,
    read: (home, cursor, signal) =>
      api.listIssues({ projectId, sourceId, state, assignee, query, limit, homeId: home.homeId, cursor }, { signal }),
    limit,
    signal,
  });

  const served = new Set(result.homes.flatMap((home) => (home.homeId && home.state === "ready" ? [home.homeId] : [])));

  if (served.size) {
    for (const home of await readHomes()) if (home.state === "ready") served.delete(home.homeId);

    if (served.size) throw restartModuleList();
  }

  signal.throwIfAborted();

  return {
    items: result.items.map(({ value, homeId }) => ({ ...issueJson(value), homeId })),
    sources: result.sources.map(({ value, homeId }) => ({ ...statusJson(value), homeId })),
    homes: result.homes.map(({ homeId, label, state, detail }) => ({
      homeId,
      label,
      state,
      ...(detail && { detail }),
    })),
    nextCursor: result.next.length ? session.store(binding, result.next) : "",
  };
}

function issueJson(message: connectors.IssueListItem) {
  const { source, otherSources, workspaces, updatedAt, ...row } = messageFields(message);

  return {
    ...row,
    ...(source && { source: messageFields(source) }),
    otherSources: otherSources.map(messageFields),
    workspaces: workspaces.map((match) => {
      const { workspace, ...fields } = messageFields(match);

      return { ...fields, ...(workspace && { workspace: messageFields(workspace) }) };
    }),
    ...(updatedAt && { updatedAt: timestampJson(updatedAt) }),
  };
}

function statusJson(message: connectors.IssueSourceStatus) {
  const { source, status } = message;
  const timestamps = status && messageFields(status);
  const { retryAt, verifiedAt, ...fields } = timestamps ?? {};

  return {
    ...(source && { source: messageFields(source) }),
    ...(status && {
      status: {
        ...fields,
        ...(retryAt && { retryAt: timestampJson(retryAt) }),
        ...(verifiedAt && { verifiedAt: timestampJson(verifiedAt) }),
      },
    }),
  };
}
