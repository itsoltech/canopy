import type { connectors } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { TrackedFeed, type TrackedPage } from "#lib/features/tracked/tracked-feed.svelte.ts";
import * as api from "./issues-api.ts";
import type { IssueQuery, IssueRow, IssueSourceEntry } from "./issues-api.ts";

/** An account the Account filter offers, with the computer it is connected on. */
export interface IssueAccount {
  sourceId: string;
  label: string;
  provider: string;
  kind: string;
  homeId: string;
  homeLabel: string;
}

export const ISSUE_FILTERS: IssueQuery = { state: "open", assignee: "all", projectId: "", sourceId: "", query: "" };

/**
 * What the Issues view keeps beside its list: the accounts the last unfiltered read reported (a filter on one account
 * still offers the others) and the issue last shown, kept while a refresh or a filter drops it from the rows.
 */
class IssueMemory {
  accounts = $state.raw<readonly IssueAccount[]>([]);
  opened = $state.raw<IssueRow>();

  clear() {
    this.accounts = [];
    this.opened = undefined;
  }
}

export const issueMemory = new IssueMemory();

/** The accounts of a page, once each: a Jira account reports one status per site. */
function recordAccounts(page: TrackedPage<IssueRow, IssueSourceEntry>, merge: boolean) {
  const homes = new Map(page.homes.map((home) => [home.homeId, home.label]));
  const accounts = new Map(merge ? issueMemory.accounts.map((account) => [accountKey(account), account]) : []);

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

const accountKey = (account: Pick<IssueAccount, "homeId" | "sourceId">) => `${account.homeId}\n${account.sourceId}`;

/** One account's site on one computer; accounts without sites have an empty `tenantKey`. */
const siteKey = (homeId: string, source: { sourceId: string; tenantKey: string }) =>
  `${homeId}\n${source.sourceId}\n${source.tenantKey}`;

const entrySiteKey = (entry: IssueSourceEntry) =>
  siteKey(entry.homeId, entry.source ?? { sourceId: entry.status?.sourceId ?? "", tenantKey: "" });

/**
 * Forgets the issue last shown once a first page read without a project filter no longer has its computer, or its
 * computer answered without one of the account sites that listed it (disconnected, say). A read of one account
 * (`sourceId`) covers only that account's sites; an unreachable computer says nothing about its accounts.
 */
function forgetGone(page: TrackedPage<IssueRow, IssueSourceEntry>, sourceId: string) {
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

/** The Issues view's list, shared by its sidebar and its narrow page. */
export const issueFeed = new TrackedFeed<IssueRow, IssueSourceEntry, IssueQuery>({
  initial: ISSUE_FILTERS,
  load: async (filters, cursor, signal) => {
    const page = await api.listIssues(filters, cursor, signal);

    // Only a read of every account lists them all; a project filter may leave some out, so it only adds.
    if (!filters.sourceId && !signal.aborted) recordAccounts(page, !!cursor || !!filters.projectId);

    if (!filters.projectId && !cursor && !signal.aborted) forgetGone(page, filters.sourceId);

    return page;
  },
  sourceKey: entrySiteKey,
  typed: ["query"],
  onreset: () => issueMemory.clear(),
});

/** Whether a server filter other than the default is on (the query aside). */
export const issueFiltered = (filters: IssueQuery): boolean =>
  filters.state !== "open" || filters.assignee !== "all" || !!filters.projectId || !!filters.sourceId;

/** The unfiltered list came back empty because no account on any reachable computer lists issues. */
export function issueNoAccounts(): boolean {
  const { status, rows, sources, homes, filters } = issueFeed;

  return (
    status === "ready" &&
    !rows.length &&
    !sources.length &&
    !issueFiltered(filters) &&
    !filters.query.trim() &&
    homes.every((home) => home.state === "ready")
  );
}

/** Every issue: any state, anyone's, every project and account, no search. */
export const ALL_ISSUES: IssueQuery = { state: "all", assignee: "all", projectId: "", sourceId: "", query: "" };

/**
 * Why a chosen issue is not in the loaded list: filters that may hide it, pages not read yet, or a computer or
 * account of its home not read in full. `gone` only when a full read of everything says it no longer exists.
 */
export type MissingIssue = "filtered" | "more" | "incomplete" | "gone";

export function missingIssue(homeId: string, pagesLeft: boolean): MissingIssue {
  const { filters, nextCursor, homes, sources } = issueFeed;

  const narrowed =
    filters.state !== "all" ||
    filters.assignee !== "all" ||
    !!filters.projectId ||
    !!filters.sourceId ||
    !!filters.query.trim();

  // The current filters' next pages first; then wider filters, or more pages once the lookup stopped paging.
  if (nextCursor && pagesLeft) return "more";

  if (narrowed) return "filtered";

  if (nextCursor) return "more";
  const home = homes.find((candidate) => candidate.homeId === homeId);
  const unread = sources.some((entry) => entry.homeId === homeId && entry.status?.state !== "ready");

  return !home || home.state !== "ready" || unread ? "incomplete" : "gone";
}

/** The empty list may only lack issues because of a filter some accounts can't apply. */
export const issueFilterGapsOnly = (): boolean =>
  issueFeed.homes.every((home) => home.state === "ready") &&
  issueFeed.sources.every((entry) => ["ready", "unsupported_filter"].includes(entry.status?.state ?? ""));

export const issueRowKey = (row: Pick<IssueRow, "homeId" | "canonicalKey">) => `${row.homeId}\n${row.canonicalKey}`;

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

/** The account and every other one that lists the issue, primary first. */
export const issueSources = (row: IssueRow): connectors.IssueListSource[] =>
  [row.source, ...row.otherSources].filter((source) => !!source);

const providers = new Map([
  ["linear", "Linear"],
  ["atlassian", "Jira"],
  ["github", "GitHub"],
]);

/** The service an account reads issues from, as people know it. */
export const providerName = (provider: string): string => providers.get(provider) ?? "Issues";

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
