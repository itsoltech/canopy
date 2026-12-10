import { splitId } from "@canopy/domain/computers";
import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import { clearFilters, countActive } from "#lib/features/tracked/filter-model.ts";
import type { Noun } from "#lib/features/tracked/source-copy.ts";
import {
  noticeGroups,
  sourceReading,
  type GroupContext,
  type GroupSource,
  type NoticeGroup,
  type SourceStatus,
} from "#lib/features/tracked/source-groups.ts";
import { TrackedFeed } from "#lib/features/tracked/tracked-feed.svelte.ts";
import { HttpError } from "#lib/shared/http.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import * as api from "./api.ts";
import type { ProjectPullRequest } from "./api.ts";
import {
  PR_FILTERS,
  pullRequestFilterKey,
  pullRequestFilterLabel,
  pullRequestFilterStore,
  pullRequestMatches,
  type PullRequestFilters,
} from "./pull-request-filters.ts";

export type { PullRequestFilters } from "./pull-request-filters.ts";

/** A Canopy pull request (`id`, qualified on a linked computer) and the GitHub identity its snapshot reports. */
export interface PullRequestIdentity {
  id: string;
  repositoryName: string;
  repositoryId: string;
  number: number;
}

/**
 * A row read for one pull request opened outside the list. `found` and `missing` are answers; `incomplete` means some
 * pages or sources were not read; `row` stays shown while a new read runs or after an error.
 */
export interface PullRequestLookup {
  status: "loading" | "found" | "missing" | "incomplete" | "error";
  row?: ProjectPullRequest | undefined;
}

/** Pages a lookup reads at most: a query like `repo#12` also matches `#120` and later ones. */
const LOOKUP_PAGES = 4;

/** Rows opened from the list, by their Canopy pull request id: shown until a fresher row arrives. */
const opened = new SvelteMap<string, ProjectPullRequest>();
const lookups = new SvelteMap<string, PullRequestLookup>();

/** Counts resets: a lookup started before one writes nothing. */
let generation = 0;

export const pullRequestRowKey = (row: ProjectPullRequest) =>
  `${row.homeId}\n${row.repositoryName.toLowerCase()}#${row.number}`;

/** Opens listed pull requests; `pending` names the row whose destination is being read. */
class PullRequestOpener {
  pending = $state<string>();
  #controller: AbortController | undefined;

  /** Drops a resolve still running: its answer opens nothing. */
  cancel(): void {
    this.#controller?.abort();
    this.#controller = undefined;
    this.pending = undefined;
  }

  async open(row: ProjectPullRequest): Promise<void> {
    const key = pullRequestRowKey(row);

    if (this.pending === key) return;
    this.cancel();
    const controller = new AbortController();
    this.#controller = controller;
    this.pending = key;
    const from = page.url.href;
    // Only the latest click acts, and only while the page it was made on is still shown.
    const current = () => this.#controller === controller && !controller.signal.aborted && page.url.href === from;

    try {
      const destination = await api.resolveProjectPullRequest(row, controller.signal);

      if (!current()) return;

      if (destination.case === "pullRequestId") {
        opened.set(destination.value, row);
        await goto(`/pull-requests/${encodeURIComponent(destination.value)}`);
      } else if (destination.case === "externalUrl") openOnGitHub(destination.value);
      else throw new Error("No pull request destination");
    } catch (cause) {
      if (!current()) return;

      if (cause instanceof HttpError && cause.status === 409) {
        toast("Access to this pull request changed", { tone: "info", description: "Canopy refreshed the list." });
        void pullRequestFeed.refresh();
      } else {
        toast("Couldn't open the pull request", {
          tone: "error",
          description:
            cause instanceof HttpError && cause.status < 500 ? cause.message : "Check the connection, then retry.",
        });
      }
    } finally {
      if (this.#controller === controller) {
        this.#controller = undefined;
        this.pending = undefined;
      }
    }
  }
}

export const pullRequestOpener = new PullRequestOpener();

interface ProjectCatalogue {
  capabilities: api.PullRequestCapabilities;
  repositories: readonly string[];
}

/**
 * What the last answer for each project filter said the list can read and filter by: the gateways a project reads
 * decide which filters apply, and the menus keep their choices while filters narrow the rows.
 */
class PullRequestCatalogue {
  readonly #byProject = new SvelteMap<string, ProjectCatalogue>();

  /** For the shown project filter; unknown until its first answer, so chips and menu rows show until then. */
  get capabilities(): api.PullRequestCapabilities | undefined {
    return this.of(pullRequestFeed.filters.projectId)?.capabilities;
  }

  get repositories(): readonly string[] {
    return this.of(pullRequestFeed.filters.projectId)?.repositories ?? [];
  }

  of(projectId: string): ProjectCatalogue | undefined {
    return this.#byProject.get(projectId);
  }

  take(page: api.ProjectPullRequestPage, filters: PullRequestFilters): void {
    const known = this.#byProject.get(filters.projectId)?.repositories ?? [];

    // A repository filter never shrinks the list of repositories; a project filter narrows it to that project's.
    const repositories =
      page.availableRepositories.length || !filters.repository
        ? page.availableRepositories.toSorted((a, b) => a.localeCompare(b))
        : known;

    this.#byProject.set(filters.projectId, { capabilities: page.capabilities, repositories });
  }

  clear(): void {
    this.#byProject.clear();
  }
}

export const pullRequestCatalogue = new PullRequestCatalogue();

/** The filters a gateway can apply; one it can't is left out, so an older gateway still lists the rest. */
function applicable(filters: PullRequestFilters): api.PullRequestQuery {
  const can = pullRequestCatalogue.of(filters.projectId)?.capabilities;

  return {
    state: filters.state,
    query: filters.query,
    projectId: filters.projectId,
    ...((!can || can.involvement) && { involvement: filters.involvement }),
    ...((!can || can.reviewStatus) && { reviewStatus: filters.reviewStatus }),
    ...((!can || can.checksStatus) && { checksStatus: filters.checksStatus }),
    ...((!can || can.linkedOnly) && { linkedOnly: filters.linkedOnly }),
    ...((!can || can.repository) && { repository: filters.repository }),
  };
}

/** The Pull requests view's list, shared by its sidebar and its narrow page. */
export const pullRequestFeed = new TrackedFeed<ProjectPullRequest, api.ProjectPullRequestSource, PullRequestFilters>({
  initial: PR_FILTERS,
  load: async (filters, cursor, signal, request) => {
    const selective = pullRequestCatalogue.of(filters.projectId)?.capabilities.selectiveRefresh === true;

    // An older gateway reads everything again on any read: it gets neither a refresh nor sources to refresh.
    const page = await api.projectPullRequests(applicable(filters), cursor, signal, {
      refresh: request.refresh && selective,
      sourceIds: selective ? request.sourceIds : [],
    });

    if (!signal.aborted) pullRequestCatalogue.take(page, filters);

    return page;
  },
  sourceKey: (source) => `${source.homeId}\n${source.repositoryName}\n${source.status?.sourceId ?? ""}`,
  sourceStatus: (source) => source.status,
  rowKey: (row) => pullRequestRowKey(row),
  matches: pullRequestMatches,
  store: pullRequestFilterStore,
  typed: ["query"],
  onreset: () => {
    pullRequestOpener.cancel();
    pullRequestCatalogue.clear();
    opened.clear();
    lookups.clear();
    generation++;
  },
});

const REPOSITORY: Noun = { one: "repository", many: "repositories" };

/** Why pull requests may be missing, as notices grouped by cause and fix, most urgent first. */
export function pullRequestNoticeGroups(): NoticeGroup[] {
  const { homes, filters, lastError } = pullRequestFeed;
  const homeLabels = new Map(homes.map((home) => [home.homeId, home.label]));

  const sources = pullRequestFeed.sources.map((source): GroupSource => {
    const computer = source.homeId ? homeLabels.get(source.homeId) || "the linked computer" : undefined;
    const label = homeLabels.size > 1 ? `${source.repositoryName} on ${computer ?? "this computer"}` : undefined;

    return {
      key: `${source.homeId}|${source.repositoryName}|${source.status?.sourceId ?? ""}`,
      status: source.status,
      label: label ?? source.repositoryName,
      ...(computer && { computer }),
    };
  });

  const context: GroupContext = {
    items: "pull requests",
    source: REPOSITORY,
    service: "GitHub",
    manageHref: "/connectors/github",
    narrow: { label: "Filter by project", dimension: "project" },
    filterLabel: (key) => pullRequestFilterLabel(key, filters),
    details: "Checks and reviews",
  };

  return noticeGroups(homes, sources, context, { refreshFailed: !!lastError });
}

const ACCOUNT_REASONS = new Set(["account_selection_required", "account_disconnected"]);

const needsAccount = (status: SourceStatus | undefined) =>
  status?.state === "account_required" || !!status?.diagnostics?.some((cause) => ACCOUNT_REASONS.has(cause.reason));

/** What the list's empty states depend on. */
export interface PullRequestListFacts {
  /** Every repository needs a GitHub account first. */
  needsAccount: boolean;
  /** No project uses a GitHub repository, and every computer answered. */
  noSources: boolean;
  /** A filter or a search is on. */
  filtered: boolean;
  /** The gateway is still reading some repositories. */
  reading: boolean;
}

export function pullRequestListFacts(): PullRequestListFacts {
  const { sources, homes, filters } = pullRequestFeed;

  return {
    needsAccount: sources.length > 0 && sources.every((source) => needsAccount(source.status)),
    noSources: !sources.length && homes.every((home) => home.state === "ready"),
    filtered: countActive(filters, { defaults: PR_FILTERS, ignored: ["query"] }) > 0 || !!filters.query.trim(),
    reading: sources.some((source) => sourceReading(source.status)),
  };
}

/**
 * Puts these filters back to their defaults, by the gateway's names for them; none clears every filter, and the
 * search too with `query`.
 */
export function clearPullRequestFilters(keys: readonly string[] = [], { query = false } = {}): void {
  const known = keys.flatMap((key) => pullRequestFilterKey(key) ?? []);
  const model = { defaults: PR_FILTERS, ignored: ["query"] as const };

  pullRequestFeed.setFilters({
    ...clearFilters(model, keys.length ? known : undefined),
    ...(query && { query: "" }),
  });
}

const nodeOf = (id: string) => splitId(id).node ?? "";

/** A native row of the same computer, repository (its GitHub id when both know it) and number. */
function sameRow(row: ProjectPullRequest, target: PullRequestIdentity): boolean {
  return (
    row.accessKind === "native" &&
    row.number === target.number &&
    nodeOf(row.homeId) === nodeOf(target.id) &&
    (row.repositoryKey && target.repositoryId
      ? row.repositoryKey === target.repositoryId
      : row.repositoryName.toLowerCase() === target.repositoryName.toLowerCase())
  );
}

/**
 * The listed row of an open pull request, freshest first: the loaded list, then a read of this pull request alone,
 * then the row it was opened from. Undefined until one of them has it.
 */
/** Whether the loaded list has this pull request's row; a row that drops out (filters, refresh) needs a lookup. */
export const inLoadedList = (target: PullRequestIdentity): boolean =>
  pullRequestFeed.rows.some((row) => sameRow(row, target));

export function listedPullRequest(id: string, target?: PullRequestIdentity): ProjectPullRequest | undefined {
  const fresh = target && pullRequestFeed.rows.find((row) => sameRow(row, target));

  if (fresh) return fresh;
  const lookup = lookups.get(id);

  // A finished read is the answer, even with no row: the row it was opened from may be out of date.
  if (lookup && lookup.status !== "loading" && lookup.status !== "error") return lookup.row;

  return lookup?.row ?? opened.get(id);
}

/** Reads pages of `repo#number` until the exact pull request shows, the pages end or the limit is reached. */
async function findPullRequest(target: PullRequestIdentity, signal: AbortSignal): Promise<PullRequestLookup> {
  const filters: api.PullRequestQuery = {
    state: "all",
    query: `${target.repositoryName}#${target.number}`,
    projectId: "",
  };

  let cursor = "";
  let complete = true;

  for (let read = 0; read < LOOKUP_PAGES; read++) {
    const page = await api.projectPullRequests(filters, cursor, signal);
    const row = page.items.find((item) => sameRow(item, target));

    if (row) return { status: "found", row };
    complete &&=
      page.homes.every((home) => home.state === "ready") &&
      page.sources.every((source) => !source.status || source.status.state === "ready");
    cursor = page.nextCursor;

    if (!cursor) return { status: complete ? "missing" : "incomplete" };
  }

  return { status: "incomplete" };
}

export const pullRequestLookup = (id: string): PullRequestLookup | undefined => lookups.get(id);

/**
 * Reads the row of one pull request whatever the list's filters, for its workspaces and linked threads. The loaded
 * list answers when it has the row; returns a release that cancels the read.
 */
export function lookUpPullRequest(target: PullRequestIdentity): () => void {
  // Called from an effect: reading the list and the lookups here must not make it run again on its own write.
  return untrack(() => {
    if (pullRequestFeed.rows.some((row) => sameRow(row, target))) return () => {};

    const controller = new AbortController();
    const { id } = target;
    const started = generation;
    const current = () => !controller.signal.aborted && started === generation;
    lookups.set(id, { status: "loading", row: lookups.get(id)?.row });

    findPullRequest(target, controller.signal).then(
      (result) => {
        if (current()) lookups.set(id, result);
      },
      () => {
        if (current()) lookups.set(id, { status: "error", row: lookups.get(id)?.row });
      },
    );

    return () => controller.abort();
  });
}

/**
 * Opens a GitHub page in a new tab without access back to Canopy and without a referrer. The desktop app hands it to
 * the system browser. A tab the browser blocked leaves a button that opens it.
 */
function openOnGitHub(url: string) {
  const target = URL.parse(url);

  if (target?.protocol !== "https:") throw new Error("Unexpected pull request address");

  // The desktop window opens only https addresses, in the system browser, and always reports null.
  if (window.canopyDesktop) {
    window.open(target.href, "_blank", "noopener,noreferrer");

    return;
  }

  // A tab opened with `noopener` reports null even when it opened, so open a blank one, cut it loose and follow a
  // `noreferrer` link in it.
  const tab = window.open("", "_blank");

  if (tab) {
    tab.opener = null;
    const anchor = tab.document.createElement("a");
    anchor.href = target.href;
    anchor.rel = "noreferrer";
    tab.document.body.append(anchor);
    anchor.click();

    return;
  }

  toast("Your browser blocked the new tab", {
    tone: "info",
    description: "The pull request is on GitHub.",
    action: { label: "Open on GitHub", run: () => window.open(target.href, "_blank", "noopener,noreferrer") },
  });
}
