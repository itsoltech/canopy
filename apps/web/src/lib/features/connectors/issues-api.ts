import { connectors } from "@canopy/contracts";
import { trackedHome } from "#lib/features/tracked/homes.ts";
import type { LoadRequest, TrackedPage } from "#lib/features/tracked/tracked-feed.svelte.ts";
import { requestJson } from "#lib/shared/http.ts";
import { isString, listOf, num, objectOf, objectsOf, str, type JsonObject } from "#lib/shared/json.ts";
import { decode } from "#lib/shared/wire.ts";

/** An issue of the owner's list, with the gateway that listed it (`""`: this one). */
export type IssueRow = connectors.IssueListItem & { homeId: string };

/** How one account (one Jira site) answered, with the gateway it belongs to. */
export type IssueSourceEntry = connectors.IssueSourceStatus & { homeId: string };

export type IssueState = "open" | "closed" | "all";

/** `me`: assigned to the owner's account on each source; `unassigned`: assigned to nobody. */
export type IssueAssignee = "all" | "me" | "unassigned";

/** `me`: created by the owner's account on each source. */
export type IssueAuthor = "all" | "me";

/** The tracker an issue comes from, by the gateway's provider name. */
export type IssueProvider = "all" | "github" | "linear" | "atlassian";

export interface IssueQuery {
  state: IssueState;
  assignee: IssueAssignee;
  author: IssueAuthor;
  provider: IssueProvider;
  projectId: string;
  sourceId: string;
  /** A GitHub repository as `owner/name`; empty means every repository. */
  repository: string;
  query: string;
}

/** The filters the gateway applies beyond state, assignee, project and account; an older one applies none of them. */
export interface IssueCapabilities {
  author: boolean;
  provider: boolean;
  repository: boolean;
  /** It reads only the sources a retry names. */
  selectiveRefresh: boolean;
}

export interface IssuePage extends TrackedPage<IssueRow, IssueSourceEntry> {
  /** `2` from a gateway that knows the filters of `IssueCapabilities`. */
  listContractVersion: number;
  /** Every GitHub repository the list may read, whatever the filters. */
  availableRepositories: string[];
  capabilities: IssueCapabilities;
}

function issueCapabilities(value: JsonObject): IssueCapabilities {
  return {
    author: value["author"] === true,
    provider: value["provider"] === true,
    repository: value["repository"] === true,
    selectiveRefresh: value["selectiveRefresh"] === true,
  };
}

/** The query of one page: the filters that differ from their defaults, and what a refresh asks for. */
function issueSearch(filters: IssueQuery, cursor: string, request: LoadRequest): URLSearchParams {
  const query = new URLSearchParams({ state: filters.state, assignee: filters.assignee, limit: "30" });
  const text = filters.query.trim();

  if (filters.author !== "all") query.set("author", filters.author);

  if (filters.provider !== "all") query.set("provider", filters.provider);

  if (filters.repository) query.set("repository", filters.repository);

  if (filters.projectId) query.set("projectId", filters.projectId);

  if (filters.sourceId) query.set("sourceId", filters.sourceId);

  if (text) query.set("query", text);

  if (cursor) query.set("cursor", cursor);
  else if (request.refresh) {
    query.set("refresh", "1");

    for (const sourceId of request.sourceIds) query.append("refreshSourceId", sourceId);
  }

  return query;
}

/** One page of the owner's issues from every connected account, merged across linked computers. */
export async function listIssues(
  filters: IssueQuery,
  cursor: string,
  signal: AbortSignal,
  request: LoadRequest = { refresh: false, sourceIds: [] },
): Promise<IssuePage> {
  const search = issueSearch(filters, cursor, request);
  const body = objectOf(await requestJson("GET", `/api/issues?${search}`, undefined, 40_000, signal));

  return {
    items: objectsOf(body["items"]).map((item) => ({
      ...decode(connectors.IssueListItemSchema, item),
      homeId: str(item["homeId"]),
    })),
    sources: objectsOf(body["sources"]).map((source) => ({
      ...decode(connectors.IssueSourceStatusSchema, source),
      homeId: str(source["homeId"]),
    })),
    homes: objectsOf(body["homes"]).flatMap(trackedHome),
    nextCursor: str(body["nextCursor"]),
    listContractVersion: num(body["listContractVersion"]) || 1,
    availableRepositories: listOf(body["availableRepositories"]).filter(isString),
    capabilities: issueCapabilities(objectOf(body["capabilities"])),
  };
}
