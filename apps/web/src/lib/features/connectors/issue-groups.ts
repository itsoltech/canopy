import { splitId } from "@canopy/domain/computers";
import { trackedNotices, type NoticeContext, type SourceNotice } from "#lib/features/tracked/sources.ts";
import type { TrackedHome } from "#lib/features/tracked/tracked-feed.svelte.ts";
import { providerName } from "./issue-feed.svelte.ts";
import type { IssueRow, IssueSourceEntry } from "./issues-api.ts";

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

const context: NoticeContext = {
  items: "issues",
  service: "The service",
  access: (_state, label) => ({ title: `Connect ${label} again`, detail: "Reconnect it to list its issues." }),
  manage: { href: "/connectors" },
};

/** What kept the list from reading every computer and account in full, each once by computer, account and site. */
export function issueNotices(
  sources: readonly IssueSourceEntry[],
  homes: readonly TrackedHome[],
  names: ReadonlyMap<string, string>,
): SourceNotice[] {
  const homeLabels = new Map(homes.map((home) => [home.homeId, home.label]));

  return trackedNotices(
    homes,
    sources.map(({ source, status, homeId }) => {
      const native = source?.provider === "github" && source.kind === "native";
      const key = issueGroupKey(homeId, source) || `${homeId}\n${status?.sourceId ?? ""}`;

      return {
        key,
        status,
        label: names.get(key) || source?.label || status?.label || "An account",
        computer: homeId ? homeLabels.get(homeId) || "the linked computer" : undefined,
        href: native ? "/connectors/github" : "/connectors",
        service: source ? providerName(source.provider) : undefined,
      };
    }),
    context,
  );
}
