import { toJson, type Message } from "@bufbuild/protobuf";
import { TimestampSchema, type Timestamp } from "@bufbuild/protobuf/wkt";
import type { github, ui } from "@canopy/contracts";
import { PROJECT_PR_LIST_CAPABILITY } from "@canopy/domain/computers";
import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { moduleListHomes } from "./module-list-homes.ts";
import { mergeModuleList } from "./module-list-pages.ts";
import type { ModuleListSession } from "./module-list-session.ts";

type Lists = Pick<Client<typeof ui.GitHubService>, "listProjectPullRequests">;

type Computers = Pick<Client<typeof ui.ComputerService>, "getComputers">;

export type PullRequestFilters = Pick<
  github.ListProjectPullRequestsRequest,
  "projectId" | "state" | "query" | "limit" | "cursor"
>;

export async function listProjectPullRequests(
  session: ModuleListSession,
  api: Lists,
  computers: Computers,
  filters: PullRequestFilters,
  request: AbortSignal,
) {
  const { projectId, state, query, limit, cursor } = filters;
  const binding = JSON.stringify(["pull-requests", projectId, state, query, limit]);
  const positions = cursor ? session.resume(binding, cursor) : undefined;
  const signal = session.signal(request);

  const homes = await moduleListHomes(
    (signal) => computers.getComputers({}, { signal }),
    PROJECT_PR_LIST_CAPABILITY,
    projectId,
    signal,
  );

  if (!homes.length && !positions) throw new ConnectError("Project not found.", Code.NotFound);

  const result = await mergeModuleList({
    homes,
    projectFiltered: !!projectId,
    ...(positions && { positions }),
    timestamp: (row: github.ProjectPullRequestRow) => row.updatedAt,
    canonicalKey: (row) => `${row.repositoryName.toLowerCase()}#${row.number}`,
    read: (home, cursor, signal) =>
      api.listProjectPullRequests({ projectId, state, query, limit, homeId: home.homeId, cursor }, { signal }),
    limit,
    signal,
  });

  signal.throwIfAborted();

  return {
    items: result.items.map(({ value, homeId }) => ({
      ...rowJson(value),
      homeId,
    })),
    sources: result.sources.map(({ value, homeId }) => ({
      ...sourceJson(value),
      homeId,
    })),
    homes: result.homes.map(({ homeId, label, state, detail }) => ({
      homeId,
      label,
      state,
      ...(detail && { detail }),
    })),
    nextCursor: result.next.length ? session.store(binding, result.next) : "",
  };
}

function messageFields<T extends Message>(message: T) {
  const { $typeName: _type, $unknown: _unknown, ...fields } = message;

  return fields;
}

function rowJson(message: github.ProjectPullRequestRow) {
  const { workspaces, updatedAt, ...row } = messageFields(message);

  return {
    ...row,
    workspaces: workspaces.map(messageFields),
    ...(updatedAt && { updatedAt: timestampJson(updatedAt) }),
  };
}

function sourceJson(message: github.ProjectPullRequestSource) {
  const { status, ...source } = messageFields(message);

  if (!status) return source;
  const { verifiedAt, retryAt, ...data } = messageFields(status);

  return {
    ...source,
    status: {
      ...data,
      ...(verifiedAt && { verifiedAt: timestampJson(verifiedAt) }),
      ...(retryAt && { retryAt: timestampJson(retryAt) }),
    },
  };
}

const timestampJson = (timestamp: Timestamp) => toJson(TimestampSchema, timestamp);
