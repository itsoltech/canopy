import type { connectors } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import type { ProjectChoice } from "@canopy/domain/projects";
import { listedProjects, localProjectId } from "#lib/features/projects/project-list.ts";
import { entityId, filterStore, oneOf, shortText } from "#lib/features/tracked/feed-filters.ts";
import {
  clearFilters,
  type ActiveFilter,
  type FilterModel,
  type QuickFilter,
} from "#lib/features/tracked/filter-model.ts";
import type { IssueCapabilities, IssueProvider, IssueQuery, IssueRow, IssueState } from "./issues-api.ts";

/** The list as it opens: open issues of everyone, every tracker, project, account and repository. */
export const ISSUE_FILTERS: IssueQuery = {
  state: "open",
  assignee: "all",
  author: "all",
  provider: "all",
  projectId: "",
  sourceId: "",
  repository: "",
  query: "",
};

/** Every issue: any state, anyone's, every tracker, project, account and repository, no search. */
export const ALL_ISSUES: IssueQuery = { ...ISSUE_FILTERS, state: "all" };

const serverKeys = ["state", "assignee", "author", "provider", "projectId", "sourceId", "repository"] as const;

/** Whether a server filter other than the default is on (the query aside). */
export const issueFiltered = (filters: IssueQuery): boolean =>
  serverKeys.some((key) => filters[key] !== ISSUE_FILTERS[key]);

/** Whether the filters or the search may hide an issue that exists: anything narrower than `ALL_ISSUES`. */
export const issueNarrowed = (filters: IssueQuery): boolean =>
  serverKeys.some((key) => filters[key] !== ALL_ISSUES[key]) || !!filters.query.trim();

export const TRACKERS: readonly { value: Exclude<IssueProvider, "all">; label: string }[] = [
  { value: "github", label: "GitHub" },
  { value: "linear", label: "Linear" },
  { value: "atlassian", label: "Jira" },
];

/** The service an account reads issues from, as people know it. */
export const providerName = (provider: string): string =>
  TRACKERS.find((tracker) => tracker.value === provider)?.label ?? "Issues";

export const STATES: readonly { value: IssueState; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

/** The account and every other one that lists the issue, primary first. */
export const issueSources = (row: IssueRow): connectors.IssueListSource[] =>
  [row.source, ...row.otherSources].filter((source) => !!source);

/** The issue is assigned to the owner's account on one of the trackers' accounts that listed it. */
export const assignedToViewer = (row: IssueRow): boolean =>
  !!row.assigneeKey && issueSources(row).some((source) => source.viewerKey === row.assigneeKey);

/**
 * Whether a project and an account filter can apply together: one unset, a linked computer's own project with an
 * account there, or a project of this gateway with an account on a computer that has it too (`projectNodes`, the
 * computers of that record's workspaces: a shared project reads there under the partner's own record).
 */
export function filtersFit(projectId: string, sourceId: string, projectNodes: readonly string[]): boolean {
  if (!projectId || !sourceId) return true;
  const sourceNode = splitId(sourceId).node ?? "";
  const projectNode = splitId(projectId).node;

  if (projectNode) return projectNode === sourceNode;

  return sourceNode === "" || projectNodes.includes(sourceNode);
}

/** A project the Project filter offers, with the computers of its workspaces (`filtersFit`). */
export interface IssueProject {
  id: string;
  name: string;
  nodes: string[];
}

export function issueProjects(choices: readonly ProjectChoice[]): IssueProject[] {
  return listedProjects(choices).flatMap((project) => {
    const id = localProjectId(project) ?? project.projectIds[0] ?? project.id;

    // The computers of this record's workspaces: a shared project has a partner's workspaces under the same id,
    // while a partner's own project merged by Git origin keeps its own record.
    const nodes = [
      splitId(id).node ?? "",
      ...project.workspaces.flatMap((workspace) =>
        workspace.projectId === id ? [splitId(workspace.workerId).node ?? ""] : [],
      ),
    ];

    return id ? [{ id, name: project.name, nodes }] : [];
  });
}

/** What a change of one filter must also change so the filters still fit together. */
export interface IssueFit {
  projectNodes: (projectId: string) => readonly string[];
  /** The tracker of a known account. */
  accountProvider: (sourceId: string) => string | undefined;
}

/**
 * The change with what it implies: a project and an account on different computers exclude each other, a tracker
 * clears an account of another tracker, and a repository (GitHub only) clears another tracker and its accounts.
 */
export function fitIssueFilters(filters: IssueQuery, next: Partial<IssueQuery>, fit: IssueFit): Partial<IssueQuery> {
  const merged = { ...filters, ...next };
  const change = { ...next };
  const accountTracker = merged.sourceId ? fit.accountProvider(merged.sourceId) : undefined;
  const otherTracker = (provider: string | undefined) => !!provider && provider !== "github";

  if (
    next.projectId !== undefined &&
    !filtersFit(merged.projectId, merged.sourceId, fit.projectNodes(merged.projectId))
  )
    change.sourceId = "";
  else if (next.sourceId && !filtersFit(merged.projectId, next.sourceId, fit.projectNodes(merged.projectId)))
    change.projectId = "";

  if (next.provider !== undefined && merged.provider !== "all" && accountTracker && accountTracker !== merged.provider)
    change.sourceId = "";
  else if (next.sourceId && accountTracker && merged.provider !== "all" && accountTracker !== merged.provider)
    change.provider = "all";

  if (next.repository) {
    if (otherTracker(merged.provider)) change.provider = "all";

    if (otherTracker(accountTracker)) change.sourceId = "";
  } else if (merged.repository && (otherTracker(next.provider) || (next.sourceId && otherTracker(accountTracker))))
    change.repository = "";

  return change;
}

/** How the menus and chips name a project and an account; undefined while the list doesn't know it. */
export interface IssueFilterNames {
  project: (projectId: string) => string | undefined;
  account: (sourceId: string) => string | undefined;
  /** The gateway's filters; undefined until it answered, when every chip shows. */
  capabilities: IssueCapabilities | undefined;
}

function activeIssueFilters(filters: IssueQuery, names: IssueFilterNames): ActiveFilter<IssueQuery>[] {
  const entries: ActiveFilter<IssueQuery>[] = [];
  const add = (key: keyof IssueQuery, label: string) => entries.push({ id: key, label, keys: [key] });

  if (filters.state !== "open") add("state", filters.state === "closed" ? "Closed" : "All states");

  if (filters.assignee !== "all") add("assignee", filters.assignee === "me" ? "Assigned to me" : "Unassigned");

  if (filters.author !== "all") add("author", "Created by me");

  if (filters.provider !== "all") add("provider", providerName(filters.provider));

  if (filters.projectId) add("projectId", names.project(filters.projectId) ?? "Project");

  if (filters.sourceId) add("sourceId", names.account(filters.sourceId) ?? "Account");

  if (filters.repository) add("repository", filters.repository);

  return entries;
}

/** The Issues list's filters: its defaults, its quick chips and the names of what else is on. */
export function issueFilterModel(names: IssueFilterNames): FilterModel<IssueQuery> {
  const quick: QuickFilter<IssueQuery>[] = [
    { id: "assigned", label: "Assigned to me", set: { assignee: "me" } },
    { id: "unassigned", label: "Unassigned", set: { assignee: "unassigned" } },
  ];

  if (names.capabilities?.author !== false)
    quick.push({ id: "authored", label: "By me", hint: "Issues you created", set: { author: "me" } });

  return {
    defaults: ISSUE_FILTERS,
    ignored: ["query"],
    quick,
    active: (filters) => activeIssueFilters(filters, names),
  };
}

/** The gateway's names for the filters a source can't apply (`assignee:me` reads as `assignee`). */
const gatewayKeys = new Map<string, keyof IssueQuery>([
  ["state", "state"],
  ["assignee", "assignee"],
  ["author", "author"],
  ["provider", "provider"],
  ["project", "projectId"],
  ["repository", "repository"],
  ["query", "query"],
]);

const gatewayKey = (key: string) => gatewayKeys.get(key.split(":")[0] ?? "");

/** The change that removes the filters a source can't apply, by the gateway's names for them; none clears all. */
export function clearIssueFilters(keys: readonly string[]): Partial<IssueQuery> {
  const own = keys.flatMap((key) => gatewayKey(key) ?? []);

  if (!keys.length || !own.length) return clearFilters({ defaults: ISSUE_FILTERS, ignored: [] });

  return Object.fromEntries(own.map((key) => [key, ISSUE_FILTERS[key]]));
}

/** A filter's name by the gateway's key, for a notice about a source that can't apply it. */
export function issueFilterLabel(filters: IssueQuery, names: IssueFilterNames): (key: string) => string | undefined {
  const active = activeIssueFilters(filters, names);

  return (key) => {
    const own = gatewayKey(key);

    if (own === "query") return "Search";

    return active.find((entry) => entry.id === own)?.label;
  };
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Whether a loaded row passes the filters, as far as it can tell: the list narrows at once while the gateway answers.
 * A dimension the row can't answer (an unknown state, an account that doesn't know its owner, the project) keeps it.
 */
export function issueMatches(row: IssueRow, filters: IssueQuery): boolean {
  const sources = issueSources(row);
  const known = (value: string) => value === "open" || value === "closed";

  if (filters.state !== "all" && known(row.state) && row.state !== filters.state) return false;

  if (filters.assignee === "unassigned" && (row.assigneeKey || row.assigneeLabel)) return false;

  if (filters.assignee === "me" && sources.some((source) => source.viewerKey) && !assignedToViewer(row)) return false;

  if (filters.author === "me" && row.viewerIsAuthor === false) return false;

  if (filters.provider !== "all" && sources.length && !sources.some((source) => source.provider === filters.provider))
    return false;

  if (filters.sourceId && sources.length && !sources.some((source) => source.sourceId === filters.sourceId))
    return false;

  if (filters.repository && row.repositoryName && row.repositoryName.toLowerCase() !== filters.repository.toLowerCase())
    return false;

  const text = `${row.key} ${row.title} ${row.description}`.toLowerCase();

  return words(filters.query).every((word) => text.includes(word));
}

/** The Issues list's filters between visits, by gateway scope; the search text is never saved. */
export const issueFilterStore = filterStore("issues", ISSUE_FILTERS, {
  state: oneOf(["open", "closed", "all"]),
  assignee: oneOf(["all", "me", "unassigned"]),
  author: oneOf(["all", "me"]),
  provider: oneOf(["all", "github", "linear", "atlassian"]),
  projectId: entityId,
  sourceId: entityId,
  repository: shortText(201),
});
