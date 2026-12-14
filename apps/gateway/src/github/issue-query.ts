import { Match } from "effect";
import { isJsonArray, isJsonObject, listOf, objectOf, str, type JsonObject } from "@canopy/domain/json";
import { githubIssueRow } from "../connectors/issue-providers/github-list.ts";
import type { IssueFilters, ListedIssue } from "../connectors/issue-providers/list-common.ts";
import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import type { GitHubVariableValue } from "./client.ts";
import { GitHubHttpFailure } from "./http-failure.ts";
import type { IssueRepository } from "./issue-repository-identities.ts";

export const ISSUE_BROWSE_PAGE = 50;

/**
 * Issues only, newest update first. State and the proven assignee and creator predicates apply upstream
 * before pagination; the preview body is a bounded slice of plain text.
 */
export const issueBrowseFields =
  "hasIssuesEnabled " +
  `issues(first:${ISSUE_BROWSE_PAGE},orderBy:{field:UPDATED_AT,direction:DESC},states:$states,filterBy:$filterBy,after:$after)` +
  "{pageInfo{hasNextPage endCursor} nodes{number title bodyText url state createdAt updatedAt author{login} " +
  "assignees(first:10){nodes{login}}}}";

export const issueBrowseTypes = { states: "[IssueState!]", filterBy: "IssueFilters", after: "String" } as const;

const PREVIEW_LENGTH = 1_000;

/** Every argument is explicit: an absent filter field never means "unassigned". */
export function issueBrowseVariables(state: IssueFilters["state"], assignee: string, author: string, after: string) {
  const states = Match.value(state).pipe(
    Match.when("open", () => ["OPEN"]),
    Match.when("closed", () => ["CLOSED"]),
    Match.orElse(() => ["OPEN", "CLOSED"]),
  );

  return {
    states,
    filterBy: { ...(assignee && { assignee }), ...(author && { createdBy: author }) },
    ...(after && { after }),
  } satisfies Record<string, GitHubVariableValue>;
}

export interface IssueBrowseSlice {
  items: ListedIssue[];
  next: string;
  complete: boolean;
  diagnostics: SourceDiagnostic[];
}

interface SliceContext {
  repository: IssueRepository;
  assignee: string;
  /** Lowercase login from the author filter. */
  author: string;
  /** Lowercase verified login of the account. */
  viewer: string;
}

/** The REST field names let the GraphQL node share the existing row validation. */
function restShape(node: JsonObject) {
  const assignees = listOf(objectOf(node["assignees"])["nodes"]);
  const author = node["author"];

  return {
    number: node["number"] ?? null,
    title: str(node["title"]),
    body: str(node["bodyText"]).slice(0, PREVIEW_LENGTH),
    html_url: str(node["url"]),
    state: str(node["state"]).toLowerCase(),
    created_at: str(node["createdAt"]),
    updated_at: str(node["updatedAt"]),
    assignees: assignees.filter(isJsonObject),
    ...(isJsonObject(author) && { user: author }),
  };
}

function viewerIsAuthor(row: ListedIssue, { author, viewer }: SliceContext) {
  if (!viewer) return undefined;

  if (row.authorKey) return row.authorKey === viewer;

  return author && author === viewer ? true : undefined;
}

/** Reads one verified repository alias. Identity was checked by the batch before this runs. */
export function issueBrowseSlice(payload: JsonObject, context: SliceContext): IssueBrowseSlice {
  const repository = objectOf(objectOf(payload["data"])["repository"]);
  const subject = context.repository.name;

  if (repository["hasIssuesEnabled"] === false) return { items: [], next: "", complete: true, diagnostics: [] };
  const issues = repository["issues"];

  if (!isJsonObject(issues) || !isJsonArray(issues["nodes"]))
    throw new GitHubHttpFailure(200, 0, undefined, "invalid_response");

  const nodes = issues["nodes"].slice(0, ISSUE_BROWSE_PAGE);
  let unreadable = 0;

  const items = nodes.flatMap((node) => {
    const row = isJsonObject(node)
      ? githubIssueRow(restShape(node), subject, context.assignee, context.repository.id)
      : undefined;

    if (!row) {
      unreadable += node === null ? 1 : 0;

      return [];
    }

    const viewer = viewerIsAuthor(row, context);

    return [viewer === undefined ? row : { ...row, viewerIsAuthor: viewer }];
  });

  const info = objectOf(issues["pageInfo"]);
  const complete = info["hasNextPage"] === false;

  return {
    items,
    next: complete ? "" : str(info["endCursor"]),
    complete,
    diagnostics: unreadable
      ? [diagnostic("metadata_unavailable", { subject, unit: "rows", affectedCount: unreadable })]
      : [],
  };
}
