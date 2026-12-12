import type { ProjectChoice } from "@canopy/domain/projects";
import type { NoticeHandlers } from "#lib/features/tracked/source-groups.ts";
import { TrackedFeed, type LoadRequest } from "#lib/features/tracked/tracked-feed.svelte.ts";
import {
  ALL_ISSUES,
  clearIssueFilters,
  fitIssueFilters,
  ISSUE_FILTERS,
  issueFilterModel,
  issueFilterStore,
  issueMatches,
  issueNarrowed,
  issueProjects,
  issueSources,
  type IssueFilterNames,
} from "./issue-filters.ts";
import {
  issueAccountChoices,
  issueGroupNames,
  issueHeadingStatus,
  issueNoticeGroups,
  type IssueAccount,
} from "./issue-groups.ts";
import * as api from "./issues-api.ts";
import type { IssueCapabilities, IssuePage, IssueQuery, IssueRow, IssueSourceEntry } from "./issues-api.ts";

export type { IssueAccount } from "./issue-groups.ts";

export { ALL_ISSUES, filtersFit, ISSUE_FILTERS, issueFiltered, issueSources, providerName } from "./issue-filters.ts";

/**
 * What the Issues view keeps beside its list: the accounts and repositories the widest reads reported (a filter on
 * one still offers the others), the gateway's filters, and the issue last shown, kept while a refresh or a filter
 * drops it from the rows.
 */
class IssueMemory {
  accounts = $state.raw<readonly IssueAccount[]>([]);
  repositories = $state.raw<readonly string[]>([]);
  capabilities = $state.raw<IssueCapabilities>();
  opened = $state.raw<IssueRow>();
  // Only from this read. Older rows may outlive their thread grants in the list or the filter cache.
  histories = $state.raw(new Map<IssueRow, IssueRow["threadHistory"]>());

  clear() {
    this.accounts = [];
    this.repositories = [];
    this.capabilities = undefined;
    this.opened = undefined;
    this.histories = new Map();
  }
}

export const issueMemory = new IssueMemory();

const accountKey = (account: Pick<IssueAccount, "homeId" | "sourceId">) => `${account.homeId}\n${account.sourceId}`;

/**
 * Keeps what the menus offer. Only a first page read without a project, account, tracker or repository lists every
 * account, and only one without a project, account or tracker every repository; any other read only adds, so a filter
 * never shortens its own menu.
 */
function recordCatalogue(page: IssuePage, filters: IssueQuery, cursor: string) {
  issueMemory.capabilities = page.capabilities;
  const wideRepositories = !cursor && !filters.projectId && !filters.sourceId && filters.provider === "all";

  issueMemory.repositories = [
    ...new Set([...(wideRepositories ? [] : issueMemory.repositories), ...page.availableRepositories]),
  ].toSorted((a, b) => a.localeCompare(b));

  const merge =
    !!cursor || !!filters.projectId || !!filters.sourceId || filters.provider !== "all" || !!filters.repository;

  const homes = new Map(page.homes.map((home) => [home.homeId, home.label]));
  const accounts = new Map(merge ? issueMemory.accounts.map((account) => [accountKey(account), account]) : []);

  // Once each: a Jira account reports one status per site.
  for (const { source, homeId } of page.sources) {
    if (!source?.sourceId) continue;

    const account = {
      sourceId: source.sourceId,
      label: source.label,
      provider: source.provider,
      kind: source.kind,
      homeId,
      homeLabel: homes.get(homeId) ?? "",
    };

    accounts.set(accountKey(account), account);
  }

  issueMemory.accounts = [...accounts.values()];
}

/** One account's site on one computer; accounts without sites have an empty `tenantKey`. */
const siteKey = (homeId: string, source: { sourceId: string; tenantKey: string }) =>
  `${homeId}\n${source.sourceId}\n${source.tenantKey}`;

const entrySiteKey = (entry: IssueSourceEntry) =>
  siteKey(entry.homeId, entry.source ?? { sourceId: entry.status?.sourceId ?? "", tenantKey: "" });

/**
 * Forgets the issue last shown once a first page read of every project, tracker and repository no longer has its
 * computer, or its computer answered without one of the account sites that listed it (disconnected, say). A read of
 * one account (`sourceId`) covers only that account's sites; an unreachable computer says nothing about its accounts.
 */
function forgetGone(page: IssuePage, sourceId: string) {
  const opened = issueMemory.opened;

  if (!opened) return;
  const covered = issueSources(opened).filter((source) => !sourceId || source.sourceId === sourceId);

  if (!covered.length) return;
  const home = page.homes.find((candidate) => candidate.homeId === opened.homeId);

  if (!home) {
    if (!sourceId) issueMemory.opened = undefined;

    return;
  }

  if (home.state !== "ready") return;
  const listed = new Set(page.sources.map(entrySiteKey));

  if (covered.some((source) => !listed.has(siteKey(opened.homeId, source)))) issueMemory.opened = undefined;
}

const unreadable = new Set(["reconnect_required", "unavailable", "unsupported", "account_required", "rate_limited"]);

/**
 * Why the matches of an issue kept from an earlier read can't be trusted now: its computer, or the site of the account
 * that matched (`sourceId`), could not be read since. Undefined for an issue the loaded pages list.
 */
export function issueUnverified(row: IssueRow, sourceId: string): string | undefined {
  if (issueFeed.rows.some((listed) => listed.homeId === row.homeId && listed.canonicalKey === row.canonicalKey))
    return undefined;

  const home = issueFeed.homes.find((candidate) => candidate.homeId === row.homeId);

  if (row.homeId && (!home || home.state !== "ready")) return `${home?.label || "Its computer"} can't be read now.`;
  const source = issueSources(row).find((candidate) => candidate.sourceId === sourceId);
  const key = siteKey(row.homeId, source ?? { sourceId, tenantKey: "" });
  const entry = issueFeed.sources.find((candidate) => entrySiteKey(candidate) === key);
  const state = entry?.status?.state ?? "";
  const label = entry?.source?.label || source?.label || "its account";

  if (state === "reconnect_required") return `Reconnect ${label} first.`;

  return unreadable.has(state) ? `Canopy can't read ${label} now.` : undefined;
}

/** A refresh asks the gateway past its cache only once it said it can; an older one reads as before. */
const supported = (request: LoadRequest): LoadRequest =>
  issueMemory.capabilities?.selectiveRefresh ? request : { refresh: false, sourceIds: [] };

export const issueRowKey = (row: Pick<IssueRow, "homeId" | "canonicalKey">) => `${row.homeId}\n${row.canonicalKey}`;

/** The Issues view's list, shared by its sidebar and its narrow page. */
export const issueFeed = new TrackedFeed<IssueRow, IssueSourceEntry, IssueQuery>({
  initial: ISSUE_FILTERS,
  onrelease: () => {
    issueMemory.histories = new Map();
  },
  load: async (filters, cursor, signal, request) => {
    const page = await api.listIssues(filters, cursor, signal, supported(request));

    if (signal.aborted) return page;
    const histories = new Map(cursor ? issueMemory.histories : []);
    page.items = page.items.map(({ threadHistory, ...row }) => {
      histories.set(row, threadHistory);

      return row;
    });
    issueMemory.histories = histories;
    recordCatalogue(page, filters, cursor);

    if (!filters.projectId && filters.provider === "all" && !filters.repository && !cursor)
      forgetGone(page, filters.sourceId);

    return page;
  },
  sourceKey: entrySiteKey,
  sourceStatus: (entry) => entry.status,
  matches: issueMatches,
  rowKey: issueRowKey,
  store: issueFilterStore,
  typed: ["query"],
  onreset: () => issueMemory.clear(),
});

/** Widens the list to every issue for a link to one it doesn't show; the saved filters stay as they are. */
export const showAllIssues = (): void => issueFeed.setFilters(ALL_ISSUES, { persist: false });

/** The unfiltered list came back empty because no account on any reachable computer lists issues. */
export function issueNoAccounts(): boolean {
  const { status, rows, sources, homes, filters } = issueFeed;

  return (
    status === "ready" &&
    !rows.length &&
    !sources.length &&
    !issueNarrowed({ ...filters, state: "all" }) &&
    homes.every((home) => home.state === "ready")
  );
}

/**
 * Why a chosen issue is not in the loaded list: filters that may hide it, pages not read yet, or a computer or
 * account of its home not read in full. `gone` only when a full read of everything says it no longer exists.
 */
export type MissingIssue = "filtered" | "more" | "incomplete" | "gone";

export function missingIssue(homeId: string, pagesLeft: boolean): MissingIssue {
  const { filters, nextCursor, homes, sources } = issueFeed;

  // The current filters' next pages first; then wider filters, or more pages once the lookup stopped paging.
  if (nextCursor && pagesLeft) return "more";

  if (issueNarrowed(filters)) return "filtered";

  if (nextCursor) return "more";
  const home = homes.find((candidate) => candidate.homeId === homeId);
  const unread = sources.some((entry) => entry.homeId === homeId && entry.status?.state !== "ready");

  return !home || home.state !== "ready" || unread ? "incomplete" : "gone";
}

/** The Issues view with one issue chosen; this gateway's issues leave out `home`. */
export function issueHref(row: Pick<IssueRow, "homeId" | "canonicalKey">): string {
  const query = new URLSearchParams(
    row.homeId ? { home: row.homeId, issue: row.canonicalKey } : { issue: row.canonicalKey },
  );

  return `/issues?${query}`;
}

/** The chosen issue: the loaded row first, else the one last shown with the same home and key. */
export function chosenIssue(homeId: string, canonicalKey: string): { row: IssueRow; listed: boolean } | undefined {
  const listed = issueFeed.rows.find((row) => row.homeId === homeId && row.canonicalKey === canonicalKey);

  if (listed) return { row: listed, listed: true };
  const kept = issueMemory.opened;

  return kept && kept.homeId === homeId && kept.canonicalKey === canonicalKey
    ? { row: kept, listed: false }
    : undefined;
}

/**
 * One place that shows the list (the sidebar, the narrow page, the wide page's empty states): the filter model with
 * the names its menus know, the notices and heading icons of the last read, and its own filter menu and status panel.
 * Filter changes go through `setFilters`, so filters that can't apply together clear each other.
 */
export class IssuePane {
  menuOpen = $state(false);
  statusOpen = $state(false);
  #choices = (): readonly ProjectChoice[] => [];
  readonly projects = $derived(issueProjects(this.#choices()));
  readonly accounts = $derived(issueAccountChoices(issueMemory.accounts));

  readonly names: IssueFilterNames = $derived({
    project: (id) => this.projects.find((project) => project.id === id)?.name,
    account: (id) => this.accounts.find((account) => account.id === id)?.name,
    capabilities: issueMemory.capabilities,
  });

  readonly model = $derived(issueFilterModel(this.names));
  readonly groupNames = $derived(issueGroupNames(issueFeed.rows, issueFeed.sources, issueFeed.homes));

  readonly groups = $derived(
    issueNoticeGroups({
      sources: issueFeed.sources,
      homes: issueFeed.homes,
      filters: issueFeed.filters,
      refreshFailed: !!issueFeed.lastError,
      names: this.groupNames,
      projects: this.projects.length,
      filterNames: this.names,
    }),
  );

  readonly headings = $derived(issueHeadingStatus(issueFeed.sources, this.groups, this.groupNames));
  readonly handlers: NoticeHandlers;

  /** `menu`: the pane has a filter menu that `Filter by project` opens. */
  constructor(choices: () => readonly ProjectChoice[], { menu = true }: { menu?: boolean } = {}) {
    this.#choices = choices;

    this.handlers = {
      onretry: (sourceIds) => void issueFeed.retry(sourceIds),
      onclear: (keys) => this.setFilters(clearIssueFilters(keys)),
      ...(menu && {
        onfilter: () => {
          this.statusOpen = false;
          this.menuOpen = true;
        },
      }),
    };
  }

  setFilters(next: Partial<IssueQuery>): void {
    issueFeed.setFilters(
      fitIssueFilters(issueFeed.filters, next, {
        projectNodes: (id) => this.projects.find((project) => project.id === id)?.nodes ?? [],
        accountProvider: (id) => issueMemory.accounts.find((account) => account.sourceId === id)?.provider,
      }),
    );
  }
}
