import { splitId } from "@canopy/domain/computers";
import type { ProjectChoice } from "@canopy/domain/projects";
import { listedProjects, localProjectId } from "#lib/features/projects/project-list.ts";
import { entityId, filterStore, flag, oneOf, shortText } from "#lib/features/tracked/feed-filters.ts";
import type { ActiveFilter, FilterModel, QuickFilter } from "#lib/features/tracked/filter-model.ts";
import type {
  ProjectPullRequest,
  PullRequestCapabilities,
  PullRequestChecksStatus,
  PullRequestInvolvement,
  PullRequestReviewStatus,
  PullRequestState,
} from "./api.ts";

/** The pull request list's filters; every one but `query` is kept between visits. */
export interface PullRequestFilters {
  state: PullRequestState;
  involvement: PullRequestInvolvement;
  reviewStatus: PullRequestReviewStatus;
  checksStatus: PullRequestChecksStatus;
  /** Only pull requests linked to a thread. */
  linkedOnly: boolean;
  projectId: string;
  /** `owner/name`, lower case; empty lists every repository. */
  repository: string;
  query: string;
}

export const PR_FILTERS: PullRequestFilters = {
  state: "open",
  involvement: "all",
  reviewStatus: "all",
  checksStatus: "all",
  linkedOnly: false,
  projectId: "",
  repository: "",
  query: "",
};

interface Choice<Value extends string> {
  value: Value;
  label: string;
  /** The removable chip's text, when the menu's words need context there. */
  chip?: string;
  description?: string;
}

export const PR_STATES: readonly Choice<PullRequestState>[] = [
  { value: "open", label: "Open" },
  { value: "draft", label: "Drafts" },
  { value: "merged", label: "Merged" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All", chip: "All states" },
];

export const PR_INVOLVEMENTS: readonly Choice<PullRequestInvolvement>[] = [
  { value: "all", label: "All pull requests" },
  { value: "assigned", label: "Assigned to me" },
  { value: "review_requested", label: "To review", description: "Review requested from you" },
  { value: "authored", label: "Created by me" },
  { value: "any_mine", label: "Involving me", description: "Assigned to, created by or waiting for you" },
];

export const PR_REVIEWS: readonly Choice<PullRequestReviewStatus>[] = [
  { value: "all", label: "Any review" },
  { value: "review_required", label: "Review required" },
  { value: "changes_requested", label: "Changes requested" },
  { value: "approved", label: "Approved" },
];

export const PR_CHECKS: readonly Choice<PullRequestChecksStatus>[] = [
  { value: "all", label: "Any checks" },
  { value: "failure", label: "Failing", chip: "Checks failing" },
  { value: "pending", label: "Pending", chip: "Checks pending" },
  { value: "success", label: "Passed", chip: "Checks passed" },
];

const values = <Value extends string>(choices: readonly Choice<Value>[]) => choices.map((choice) => choice.value);

const named = <Value extends string>(choices: readonly Choice<Value>[], value: Value) => {
  const choice = choices.find((candidate) => candidate.value === value);

  return choice?.chip ?? choice?.label ?? value;
};

/** The quick chips; one the gateway can't apply is hidden. */
function quickFilters(capabilities: PullRequestCapabilities | undefined): QuickFilter<PullRequestFilters>[] {
  if (capabilities && !capabilities.involvement) return [];

  return [
    { id: "assigned", label: "Assigned to me", set: { involvement: "assigned" } },
    {
      id: "review_requested",
      label: "To review",
      hint: "Pull requests that wait for your review",
      set: { involvement: "review_requested" },
    },
    { id: "authored", label: "By me", hint: "Pull requests you created", set: { involvement: "authored" } },
  ];
}

export interface ProjectOption {
  id: string;
  name: string;
}

/** The projects the Project filter offers, by the id the list filters with: this computer's record first. */
export const projectOptions = (choices: readonly ProjectChoice[]): ProjectOption[] =>
  listedProjects(choices).flatMap((project) => {
    const id = localProjectId(project) ?? project.projectIds[0] ?? project.id;

    return id ? [{ id, name: project.name }] : [];
  });

export interface PullRequestFilterNames {
  /** A project's name by the id the filter holds. */
  project: (id: string) => string | undefined;
  /** A repository's name as GitHub writes it, by the lower-case name the filter holds. */
  repository?: ((name: string) => string | undefined) | undefined;
}

/** What the strip and the filter button need: defaults, quick chips and the names of the filters that are on. */
export function pullRequestFilterModel(
  capabilities: PullRequestCapabilities | undefined,
  names: PullRequestFilterNames,
): FilterModel<PullRequestFilters> {
  return {
    defaults: PR_FILTERS,
    ignored: ["query"],
    quick: quickFilters(capabilities),
    active: (filters) => {
      const on: ActiveFilter<PullRequestFilters>[] = [];
      const add = (id: keyof PullRequestFilters, label: string) => on.push({ id, label, keys: [id] });

      if (filters.state !== PR_FILTERS.state) add("state", named(PR_STATES, filters.state));

      if (filters.involvement !== "all") add("involvement", named(PR_INVOLVEMENTS, filters.involvement));

      if (filters.reviewStatus !== "all") add("reviewStatus", named(PR_REVIEWS, filters.reviewStatus));

      if (filters.checksStatus !== "all") add("checksStatus", named(PR_CHECKS, filters.checksStatus));

      if (filters.linkedOnly) add("linkedOnly", "Linked");

      if (filters.projectId) add("projectId", names.project(filters.projectId) ?? "Project");

      if (filters.repository) add("repository", names.repository?.(filters.repository) ?? filters.repository);

      return on;
    },
  };
}

/** The filters the gateway names in a notice (`review_status`, `involvement:authored`), as the list's keys. */
const gatewayKeys = new Map<string, keyof PullRequestFilters>([
  ["state", "state"],
  ["involvement", "involvement"],
  ["review_status", "reviewStatus"],
  ["reviewStatus", "reviewStatus"],
  ["checks_status", "checksStatus"],
  ["checksStatus", "checksStatus"],
  ["linked_only", "linkedOnly"],
  ["linkedOnly", "linkedOnly"],
  ["project", "projectId"],
  ["project_id", "projectId"],
  ["projectId", "projectId"],
  ["repository", "repository"],
  ["query", "query"],
]);

export const pullRequestFilterKey = (key: string): keyof PullRequestFilters | undefined =>
  gatewayKeys.get(key.split(":")[0] ?? "");

const dimensionNames: Readonly<Record<keyof PullRequestFilters, string>> = {
  state: "State",
  involvement: "Involvement",
  reviewStatus: "Review",
  checksStatus: "Checks",
  linkedOnly: "Linked to a thread",
  projectId: "Project",
  repository: "Repository",
  query: "Search",
};

/** A filter's name in a notice (`Assigned to me`); undefined for a key this list does not know. */
export function pullRequestFilterLabel(key: string, filters: PullRequestFilters): string | undefined {
  const known = pullRequestFilterKey(key);

  if (!known) return undefined;

  if (known === "involvement" && filters.involvement !== "all") return named(PR_INVOLVEMENTS, filters.involvement);

  return dimensionNames[known];
}

export type ChecksOutcome = Exclude<PullRequestChecksStatus, "all">;

const CHECK_OUTCOMES = new Map<string, ChecksOutcome>([
  ["failure", "failure"],
  ["error", "failure"],
  ["timed_out", "failure"],
  ["action_required", "failure"],
  ["pending", "pending"],
  ["expected", "pending"],
  ["in_progress", "pending"],
  ["queued", "pending"],
  ["success", "success"],
]);

/** What a row's checks state comes to: failing, pending or passed; undefined when GitHub gave none of these. */
export const checksOutcome = (state: string): ChecksOutcome | undefined => CHECK_OUTCOMES.get(state.toLowerCase());

const RELATIONS: Readonly<Record<Exclude<PullRequestInvolvement, "all" | "any_mine">, string>> = {
  assigned: "viewer_assigned",
  review_requested: "viewer_review_requested",
  authored: "viewer_authored",
};

function involves(row: ProjectPullRequest, involvement: PullRequestInvolvement): boolean {
  if (involvement === "all") return true;

  const relations =
    involvement === "any_mine" ? (["assigned", "review_requested", "authored"] as const) : [involvement];

  return relations.some(
    (relation) => row.viewerRelations.includes(relation) || row.unknownFields.includes(RELATIONS[relation]),
  );
}

function stateMatches(row: ProjectPullRequest, state: PullRequestState): boolean {
  if (state === "all") return true;

  // GitHub counts drafts as open.
  return state === "open" ? row.state === "open" || row.state === "draft" : row.state === state;
}

function checksMatch(row: ProjectPullRequest, checks: PullRequestChecksStatus): boolean {
  if (checks === "all" || row.unknownFields.includes("checks_state")) return true;
  const state = row.checksState.toLowerCase();

  return state === "" || state === "unavailable" || checksOutcome(state) === checks;
}

const sameProject = (a: string, b: string) => a === b || splitId(a).id === splitId(b).id;

function textMatches(row: ProjectPullRequest, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${row.title} ${row.author} ${row.repositoryName}#${row.number} #${row.number}`.toLowerCase();

  return words.every((word) => text.includes(word));
}

/**
 * Whether a loaded row passes the filters as far as it can tell, for the moment before the gateway answers. A
 * dimension the row can't answer (an unknown relation, checks or review it did not read) keeps the row.
 */
export function pullRequestMatches(row: ProjectPullRequest, filters: PullRequestFilters): boolean {
  const review = filters.reviewStatus;

  return (
    stateMatches(row, filters.state) &&
    involves(row, filters.involvement) &&
    checksMatch(row, filters.checksStatus) &&
    (review === "all" || row.unknownFields.includes("review_decision") || row.reviewDecision === review) &&
    (!filters.linkedOnly || row.linkedThreadCount > 0) &&
    (!filters.projectId ||
      !row.workspaces.length ||
      row.workspaces.some((workspace) => sameProject(workspace.projectId, filters.projectId))) &&
    (!filters.repository || row.repositoryName.toLowerCase() === filters.repository) &&
    (!filters.query.trim() || textMatches(row, filters.query))
  );
}

/** The filters saved between visits, by gateway scope; never the search text. */
export const pullRequestFilterStore = filterStore("pull-requests", PR_FILTERS, {
  state: oneOf(values(PR_STATES)),
  involvement: oneOf(values(PR_INVOLVEMENTS)),
  reviewStatus: oneOf(values(PR_REVIEWS)),
  checksStatus: oneOf(values(PR_CHECKS)),
  linkedOnly: flag,
  projectId: entityId,
  repository: shortText(201),
});
