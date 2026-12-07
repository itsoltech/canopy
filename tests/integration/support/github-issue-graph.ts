import { isJsonObject, listOf, str, type JsonObject } from "@canopy/domain/json";
import { issueTime } from "./owner-issues.ts";

export interface GraphIssue {
  number: number;
  title?: string;
  state?: "OPEN" | "CLOSED";
  updatedAt?: string;
  author?: string;
  assignees?: string[];
  /** A pull request URL that a broken upstream might put in an issue connection. */
  pull?: boolean;
}

export interface GraphRepository {
  id: number;
  issues: GraphIssue[];
  hasIssuesEnabled?: boolean;
  denied?: "FORBIDDEN" | "NOT_FOUND" | "RATE_LIMITED";
}

export interface BrowseRequest {
  repository: string;
  states: string[];
  filterBy: JsonObject;
  after: string;
}

/** Serves `CanopyIssueBrowse` aliases from a repository table and records every alias request. */
export function issueBrowseGraph(repositories: () => ReadonlyMap<string, GraphRepository>) {
  const requests: BrowseRequest[][] = [];

  const handler = (query: string, variables: JsonObject) => {
    if (!query.includes("CanopyIssueBrowse")) return undefined;
    const aliases = new Map<string, JsonObject | null>();
    const errors: JsonObject[] = [];
    const batch: BrowseRequest[] = [];

    for (let index = 0; `owner${index}` in variables; index++) {
      const repository = `${str(variables[`owner${index}`])}/${str(variables[`name${index}`])}`;
      const filterBy = variables[`filterBy${index}`];
      const states = listOf(variables[`states${index}`]).map(str);
      const after = str(variables[`after${index}`]);
      batch.push({ repository, states, filterBy: isJsonObject(filterBy) ? filterBy : {}, after });
      const repo = repositories().get(repository);
      const alias = `r${index}`;

      if (!repo || repo.denied) {
        aliases.set(alias, null);
        errors.push({ type: repo?.denied ?? "NOT_FOUND", path: [alias], message: "Could not resolve" });
        continue;
      }

      const filter = isJsonObject(filterBy) ? filterBy : {};

      const matching = repo.issues
        .filter(
          (issue) =>
            states.includes(issue.state ?? "OPEN") &&
            (!filter["assignee"] || (issue.assignees ?? []).includes(str(filter["assignee"]))) &&
            (!filter["createdBy"] || issue.author === str(filter["createdBy"])),
        )
        .sort((a, b) => (b.updatedAt ?? issueTime).localeCompare(a.updatedAt ?? issueTime) || b.number - a.number);

      const start = Number(after || 0);
      const nodes = matching.slice(start, start + 50).map((issue) => graphNode(repository, issue));
      const end = start + nodes.length;

      aliases.set(alias, {
        databaseId: repo.id,
        nameWithOwner: repository,
        hasIssuesEnabled: repo.hasIssuesEnabled ?? true,
        issues: { pageInfo: { hasNextPage: end < matching.length, endCursor: String(end) }, nodes },
      });
    }

    requests.push(batch);

    const rateLimit = { cost: 1, remaining: 4990, resetAt: "2099-01-01T00:00:00Z" };

    return Response.json({ data: { rateLimit, ...Object.fromEntries(aliases) }, ...(errors.length && { errors }) });
  };

  return { handler, requests };
}

function graphNode(repository: string, issue: GraphIssue): JsonObject {
  return {
    number: issue.number,
    title: issue.title ?? `Issue ${issue.number}`,
    bodyText: "",
    url: `https://github.com/${repository}/${issue.pull ? "pull" : "issues"}/${issue.number}`,
    state: issue.state ?? "OPEN",
    updatedAt: issue.updatedAt ?? issueTime,
    author: issue.author ? { login: issue.author } : null,
    assignees: { nodes: (issue.assignees ?? []).map((login) => ({ login })) },
  };
}

/** Installation repositories for a device account, served on the catalogue route. */
export function installationRepositories(repositories: ReadonlyMap<string, GraphRepository>) {
  return Response.json({
    total_count: repositories.size,
    repositories: [...repositories].map(([name, { id }]) => ({
      id,
      full_name: name,
      private: true,
      permissions: { pull: true },
    })),
  });
}
