import { splitId } from "@canopy/domain/computers";
import type { GroupStatus } from "#lib/features/tracked/TrackedList.svelte";
import {
  noticeGroups,
  type GroupContext,
  type GroupSource,
  type NoticeGroup,
} from "#lib/features/tracked/source-groups.ts";
import type { TrackedHome } from "#lib/features/tracked/tracked-feed.svelte.ts";
import { issueFilterLabel, providerName, type IssueFilterNames } from "./issue-filters.ts";
import type { IssueQuery, IssueRow, IssueSourceEntry } from "./issues-api.ts";

type Source = NonNullable<IssueRow["source"]>;

/**
 * Something listed under a name, with words that can tell it apart from another of the same name, best first. The
 * last hint must be unique to its key: it is the fallback.
 */
export interface Named {
  key: string;
  name: string;
  hints: readonly string[];
}

/**
 * A name for each key, unique in the list: a name another key shares gets the first hint that differs between all of
 * them, and a name still shared after that (with any other name) gets the last hint, then a number.
 */
export function distinctNames(entries: readonly Named[]): Map<string, string> {
  const unique = [...new Map(entries.map((entry) => [entry.key, entry])).values()];
  const names = new Map<string, string>();

  for (const members of Map.groupBy(unique, (entry) => entry.name.toLowerCase()).values()) {
    const at =
      members.length > 1
        ? (members[0]?.hints.findIndex(
            (_hint, index) => new Set(members.map((member) => member.hints[index] ?? "")).size === members.length,
          ) ?? -1)
        : -1;

    for (const member of members) {
      const hint = members.length > 1 ? (member.hints[at] ?? member.hints.at(-1)) : "";
      names.set(member.key, hint ? `${member.name} · ${hint}` : member.name);
    }
  }

  return unclashed(unique, names);
}

/**
 * The names again with none shared, compared without case against every other name in the list: a shared name gets
 * the entry's last hint, then a number until it is free.
 */
function unclashed(entries: readonly Named[], names: Map<string, string>): Map<string, string> {
  const lower = (name: string) => name.toLowerCase();
  const counts = new Map<string, number>();

  for (const name of names.values()) counts.set(lower(name), (counts.get(lower(name)) ?? 0) + 1);
  const taken = new Set([...counts].flatMap(([name, count]) => (count === 1 ? [name] : [])));

  for (const entry of entries) {
    const name = names.get(entry.key) ?? entry.name;

    if (counts.get(lower(name)) === 1) continue;
    const base = `${name} · ${entry.hints.at(-1) ?? entry.key}`;
    let candidate = base;

    for (let number = 2; taken.has(lower(candidate)); number++) candidate = `${base} · ${number}`;
    taken.add(lower(candidate));
    names.set(entry.key, candidate);
  }

  return names;
}

/** A computer told apart by its node id, for one named like another; empty for this one. */
export const computerHint = (id: string): string => {
  const node = splitId(id).node;

  return node ? `computer ${node.slice(0, 8)}` : "";
};

/** An account told apart by its whole id, with its computer's node and its site: unique to it. */
export const accountHint = (sourceId: string, tenantKey = ""): string => {
  const { id, node } = splitId(sourceId);

  return [id, node, tenantKey].filter(Boolean).join(" · ");
};

/** How an account reads issues, when two of one name differ only in that. */
export const kindName = (source: Pick<Source, "kind" | "provider">): string =>
  source.kind === "mcp" ? "MCP" : providerName(source.provider);

/** The group of an issue: one account's site on one computer. */
export const issueGroupKey = (homeId: string, source: Pick<Source, "sourceId" | "tenantKey"> | undefined): string =>
  source ? `${homeId}\n${source.sourceId}\n${source.tenantKey}` : "";

const add = <K, V>(map: Map<K, Set<V>>, key: K, value: V) => map.set(key, (map.get(key) ?? new Set()).add(value));

/**
 * The heading of each account group: its name, its site when the account has several, its computer when the name is
 * on several; groups still named alike get a site key, a computer, a kind or the account's id. One pass over the rows
 * and sources, then one name per group.
 */
export function issueGroupNames(
  rows: readonly IssueRow[],
  sources: readonly IssueSourceEntry[],
  homes: readonly TrackedHome[],
): Map<string, string> {
  const homeLabels = new Map(homes.map((home) => [home.homeId, home.label]));
  const computerOf = (homeId: string) => homeLabels.get(homeId) || (homeId ? "Linked computer" : "This computer");
  const groups = new Map<string, { homeId: string; source: Source }>();
  const nameHomes = new Map<string, Set<string>>();
  const accountSites = new Map<string, Set<string>>();

  const note = (homeId: string, source: Source | undefined) => {
    if (!source) return;
    const key = issueGroupKey(homeId, source);

    if (groups.has(key)) return;
    groups.set(key, { homeId, source });
    add(nameHomes, source.label.toLowerCase(), homeId);
    add(accountSites, `${homeId}\n${source.sourceId}`, source.tenantKey);
  };

  for (const row of rows) note(row.homeId, row.source);

  for (const entry of sources) note(entry.homeId, entry.source);

  const named = [...groups].map(([key, { homeId, source }]): Named => {
    const parts = [source.label || providerName(source.provider)];

    if ((accountSites.get(`${homeId}\n${source.sourceId}`)?.size ?? 0) > 1)
      parts.push(source.tenantLabel || source.tenantKey);

    if ((nameHomes.get(source.label.toLowerCase())?.size ?? 0) > 1) parts.push(computerOf(homeId));

    return {
      key,
      name: parts.filter(Boolean).join(" · "),
      hints: [
        source.tenantKey,
        computerOf(homeId),
        computerHint(source.sourceId),
        kindName(source),
        accountHint(source.sourceId, source.tenantKey),
      ],
    };
  });

  return distinctNames(named);
}

/** An account the Account filter offers, with the computer it is connected on. */
export interface IssueAccount {
  sourceId: string;
  label: string;
  provider: string;
  kind: string;
  homeId: string;
  homeLabel: string;
}

/** One entry per account and computer, also for a Jira account with several sites; alike names get told apart. */
export function issueAccountChoices(accounts: readonly IssueAccount[]): { id: string; name: string }[] {
  const homes = new Set(accounts.map((account) => account.homeId));

  const names = distinctNames(
    accounts.map((account) => {
      const name = account.label || providerName(account.provider);
      const computer = account.homeLabel || (account.homeId ? "Linked computer" : "This computer");

      return {
        key: account.sourceId,
        name: homes.size > 1 ? `${name} · ${computer}` : name,
        hints: [computer, computerHint(account.sourceId), kindName(account), accountHint(account.sourceId)],
      };
    }),
  );

  return [...names].map(([id, name]) => ({ id, name })).toSorted((a, b) => a.name.localeCompare(b.name));
}

/** What the list's notices need to know about it. */
export interface IssueNoticeFacts {
  sources: readonly IssueSourceEntry[];
  homes: readonly TrackedHome[];
  filters: IssueQuery;
  /** The last read failed while rows stay shown. */
  refreshFailed: boolean;
  /** The heading of each account group (`issueGroupNames`). */
  names: ReadonlyMap<string, string>;
  /** How many projects the Project filter offers: with one, `Filter by account` narrows instead. */
  projects: number;
  filterNames: IssueFilterNames;
}

/** Each account's site on each computer as a source of the list's notices. */
function issueGroupSources(facts: IssueNoticeFacts): GroupSource[] {
  const homeLabels = new Map(facts.homes.map((home) => [home.homeId, home.label]));

  return facts.sources.map(({ source, status, homeId }) => {
    const native = source?.provider === "github" && source.kind === "native";
    const key = issueGroupKey(homeId, source) || `${homeId}\n${status?.sourceId ?? ""}`;

    return {
      key,
      status,
      label: facts.names.get(key) || source?.label || status?.label || "An account",
      computer: homeId ? homeLabels.get(homeId) || "the linked computer" : undefined,
      href: native ? "/connectors/github" : "/connectors",
      service: source ? providerName(source.provider) : undefined,
    };
  });
}

/**
 * Why the list may lack issues, as groups: accounts and computers that need the same fix share one notice. A list
 * with several projects narrows by project; with one, by account.
 */
export function issueNoticeGroups(facts: IssueNoticeFacts): NoticeGroup[] {
  const context: GroupContext = {
    items: "issues",
    source: { one: "account", many: "accounts" },
    service: "The tracker",
    manageHref: "/connectors",
    narrow:
      facts.projects > 1
        ? { label: "Filter by project", dimension: "project" }
        : { label: "Filter by account", dimension: "account" },
    filterLabel: issueFilterLabel(facts.filters, facts.filterNames),
    unsupportedHint: "Mention an issue in a thread's message instead.",
  };

  return noticeGroups(facts.homes, issueGroupSources(facts), context, { refreshFailed: facts.refreshFailed });
}

/** What a heading's icon says about its account, by the kind of its group. */
const headingWords: Partial<Record<NoticeGroup["kind"], string>> = {
  partial: "listed in part",
  reading: "still being read",
  rate_limit: "waiting to retry",
  filter: "can't apply these filters",
  unsupported: "can't be listed",
};

/**
 * The icon on the heading of each account group whose source was not read in full, by `issueGroupKey`: the most
 * urgent group that names it, in words for its button.
 */
export function issueHeadingStatus(
  sources: readonly IssueSourceEntry[],
  groups: readonly NoticeGroup[],
  names: ReadonlyMap<string, string>,
): Map<string, GroupStatus> {
  const statuses = new Map<string, GroupStatus>();

  for (const { source, homeId } of sources) {
    const key = issueGroupKey(homeId, source);

    const group = key && groups.find((candidate) => candidate.members.some((member) => member.key === key));

    if (!group || statuses.has(key)) continue;
    const words = group.severity === "action" ? "needs attention" : (headingWords[group.kind] ?? "listed in part");
    const name = names.get(key) || source?.label || "This account";

    statuses.set(key, {
      tone: group.severity === "action" ? "warning" : "info",
      label: `${name}: ${words}. Show list status`,
    });
  }

  return statuses;
}
