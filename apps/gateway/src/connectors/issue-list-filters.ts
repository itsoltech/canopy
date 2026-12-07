import type { connectors } from "@canopy/contracts";
import { isEntityId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { Option, Schema } from "effect";
import { validIssueRepository } from "../github/issue-repository-identities.ts";
import type { IssueFilters } from "./issue-providers/list-common.ts";

const readState = Schema.decodeUnknownOption(Schema.Literals(["open", "closed", "all", "unknown"]));
const readProvider = Schema.decodeUnknownOption(Schema.Literals(["github", "linear", "atlassian"]));
const userFilter = /^user:[^\s\p{Cc}]{1,128}$/u;
const MAX_REFRESH_SOURCES = 64;

export type IssueProvider = "" | "github" | "linear" | "atlassian";

/** Request filters after validation. `refresh` and `refreshSourceIds` never bind a cursor. */
export interface IssueListFilters extends IssueFilters {
  author: string;
  provider: IssueProvider;
  repository: string;
  refresh: boolean;
  refreshSourceIds: ReadonlySet<string>;
}

function invalid(message: string): never {
  throw new ConnectError(message, Code.InvalidArgument);
}

function personFilter(value: string, name: string, sourceId: string, allowUnassigned: boolean) {
  const filter = value === "all" ? "" : value;

  if (!filter || filter === "me" || (allowUnassigned && filter === "unassigned")) return filter;

  if (!sourceId || !userFilter.test(filter)) invalid(`Choose a valid ${name} filter for one source.`);

  return filter;
}

function providerFilter(request: connectors.ListIssuesRequest, repository: string): IssueProvider {
  const value = request.provider === "all" ? "" : request.provider;
  const provider = value ? Option.getOrUndefined(readProvider(value)) : "";

  if (provider === undefined) invalid("Choose a valid issue provider.");

  if (repository && provider && provider !== "github") invalid("A repository filter applies only to GitHub.");

  return repository ? "github" : provider;
}

function repositoryFilter(value: string) {
  const repository = value.trim().toLowerCase();

  if (repository && (repository.length > 201 || !validIssueRepository(repository)))
    invalid("Choose a GitHub repository as owner/name.");

  return repository;
}

/** One canonical normalization for the gateway semantics, the cursor binding and the source scope. */
export function issueListFilters(request: connectors.ListIssuesRequest): IssueListFilters {
  const { projectId, sourceId, cursor } = request;

  for (const id of [projectId, sourceId])
    if (id && (!isEntityId(id) || id.includes("~"))) invalid("Choose a project and source for this issue list.");

  const state = Option.getOrUndefined(readState(request.state || "all"));

  if (!state || request.query.length > 256) invalid("Choose a valid issue filter and a query of up to 256 characters.");

  const refreshIds = request.refreshSourceIds.map((id) => id.toLowerCase());

  if (refreshIds.length > MAX_REFRESH_SOURCES || refreshIds.some((id) => !isEntityId(id) || id.includes("~")))
    invalid("Choose valid sources to refresh.");

  if (cursor && (request.refresh || refreshIds.length)) invalid("Refresh starts a new list without a cursor.");
  const repository = repositoryFilter(request.repository);

  return {
    state,
    assignee: personFilter(request.assignee, "assignee", sourceId, true),
    author: personFilter(request.author, "author", sourceId, false),
    query: request.query.trim(),
    provider: providerFilter(request, repository),
    repository,
    refresh: request.refresh,
    refreshSourceIds: new Set(refreshIds),
  };
}

/** Filters that select data. Refresh flags are one-shot and excluded. */
export function issueFilterBinding(filters: IssueListFilters) {
  const { state, assignee, author, query, provider, repository } = filters;

  return { state, assignee, author, query, provider, repository };
}
