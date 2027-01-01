import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { connectors, github, moduleLists, ui } from "@canopy/contracts";
import type { UiDomainClients } from "@canopy/client-state/ui-services";
import {
  MODULE_LIST_HOME,
  nodeRef,
  qualifyId,
  splitId,
  isEntityId,
  OWNER_ISSUE_LIST_CAPABILITY,
  PROJECT_PR_LIST_CAPABILITY,
  OWNER_ISSUE_LIST_V2_CAPABILITY,
  PROJECT_PR_LIST_V2_CAPABILITY,
} from "@canopy/domain/computers";
import { issueTrackerName } from "@canopy/domain/mentions";
import { Code, ConnectError } from "@connectrpc/connect";

export type Tracker = "Issues" | "Pull requests";

export type Item = connectors.IssueListItem | github.ProjectPullRequestRow;

export const defaults = {
  state: "open",
  projectId: "",
  sourceId: "",
  repository: "",
  assignee: "",
  author: "",
  provider: "",
  involvement: "",
  reviewStatus: "",
  checksStatus: "",
  linkedOnly: "",
};

export type Filters = typeof defaults;

export type Field = keyof Filters;

export interface Home {
  id: string;
  label: string;
  version: number;
  problem: string;
  via?: string;
}

export interface Source {
  account?: connectors.IssueListSource | undefined;
  label: string;
  status?: moduleLists.ModuleSourceState | undefined;
}

export interface Page {
  home: Home;
  items: Item[];
  sources: Source[];
  repositories: string[];
  cursor: string;
  error: string;
}

export function homesFor(
  kind: Tracker,
  filters: Filters,
  computers: ui.LinkedComputer[],
  projects: ui.Project[],
  version: number,
) {
  const { sourceId, projectId } = filters;
  const target = splitId(sourceId || projectId).node;
  const project = projects.find((p) => p.id === projectId);
  const homes: Home[] = target ? [] : [{ id: "", label: "This computer", version, problem: "" }];
  const issues = kind === "Issues";
  const basic = issues ? OWNER_ISSUE_LIST_CAPABILITY : PROJECT_PR_LIST_CAPABILITY;
  const advanced = issues ? OWNER_ISSUE_LIST_V2_CAPABILITY : PROJECT_PR_LIST_V2_CAPABILITY;
  let active = 0;

  for (const peer of computers) {
    const node = nodeRef(peer.nodeId);

    if (peer.relayOrigin || (target ? node !== target : !!sourceId)) continue;

    if (projectId && !target && !project?.workspaces.some((w) => splitId(w.workerId).node === node)) continue;
    const supports = peer.capabilities.includes(basic);

    const problem =
      peer.status === "needs_update" || (peer.status === "connected" && !supports)
        ? "Update Canopy on this computer."
        : peer.status !== "connected"
          ? "Reconnect this computer."
          : ++active > 4
            ? "Canopy can read up to four linked computers at once."
            : "";

    const label = peer.displayName || peer.name;
    const duplicate = computers.some((c) => c !== peer && (c.displayName || c.name) === label);
    homes.push({
      id: qualifyId(MODULE_LIST_HOME, peer.nodeId),
      via: peer.viaNodeId,
      label: duplicate ? `${label} · ${node.slice(0, 6)}` : label,
      problem,
      version: peer.capabilities.includes(advanced) ? version : 1,
    });
  }

  if (!homes.length)
    homes.push({
      id: "",
      label: "Linked computer",
      version,
      problem: "This computer is unavailable. Clear the filters or reconnect it.",
    });

  return homes;
}

export function itemId(item: Item) {
  return "canonicalKey" in item ? item.canonicalKey : `${item.repositoryName.toLowerCase()}#${item.number}`;
}

export function accountName(source: connectors.IssueListSource) {
  return [...new Set([issueTrackerName(source.provider), source.label, source.tenantLabel].filter(Boolean))].join(
    " · ",
  );
}

export interface Read {
  api: UiDomainClients;
  kind: Tracker;
  filters: Filters;
  query: string;
  homes: Home[];
}

async function page(
  read: Read,
  home: Home,
  signal: AbortSignal,
  refresh: boolean,
  sources: string[],
  previous?: Page,
  retry = true,
): Promise<Page> {
  const { api, kind, filters, query } = read;

  const {
    projectId,
    sourceId,
    state,
    assignee,
    author,
    provider,
    repository,
    involvement,
    reviewStatus,
    checksStatus,
    linkedOnly,
  } = filters;

  const empty: Page = { home, items: [], sources: [], repositories: [], cursor: "", error: home.problem };

  if (home.problem) return empty;

  if (previous && !previous.cursor) return previous;

  if (
    home.version < 2 &&
    (author || provider || repository || involvement || reviewStatus || checksStatus || linkedOnly)
  )
    return { ...empty, error: "Update Canopy on this computer or clear the filters." };

  const refreshSourceIds =
    home.version >= 2
      ? Array.from(new Set(sources.filter((id) => isEntityId(id) && splitId(id).node === splitId(home.id).node))).slice(
          0,
          64,
        )
      : [];

  const base = {
    refreshSourceIds,
    homeId: home.id,
    projectId,
    state,
    query,
    repository,
    limit: 30,
    cursor: previous?.cursor ?? "",
    refresh: refresh && home.version >= 2 && (!sources.length || !!refreshSourceIds.length),
  };

  const options = { signal, timeoutMs: 40_000 };

  try {
    const response =
      kind === "Issues"
        ? await api.connectors.listIssues(
            { ...base, sourceId, assignee, author, provider, includeThreads: true },
            options,
          )
        : await api.github.listProjectPullRequests(
            { ...base, involvement, reviewStatus, checksStatus, linkedOnly: !!linkedOnly },
            options,
          );

    const items = new Map((previous?.items ?? []).map((item) => [itemId(item), item]));

    for (const item of response.items) items.set(itemId(item), item);

    const statuses = response.sources.map((source) =>
      "repositoryName" in source
        ? { label: source.repositoryName, status: source.status }
        : {
            account: source.source,
            label: source.source ? accountName(source.source) : "Account",
            status: source.status,
          },
    );

    return {
      home,
      items: [...items.values()],
      sources: statuses,
      repositories: response.availableRepositories,
      cursor: response.nextCursor,
      error: "",
    };
  } catch (cause) {
    const { code } = ConnectError.from(cause);

    if (
      retry &&
      !signal.aborted &&
      (code === Code.Aborted || code === Code.FailedPrecondition || (previous && code === Code.InvalidArgument))
    )
      return page(read, home, signal, false, [], undefined, false);

    if (code === Code.NotFound && projectId && !sourceId && home.id && !splitId(projectId).node) return empty;

    return {
      ...empty,
      error:
        code === Code.Unimplemented
          ? "Update Canopy on this computer."
          : "Couldn’t load the list. Check the connection and retry.",
    };
  }
}

export async function readPages(
  read: Read,
  signal: AbortSignal,
  refresh: boolean,
  previous?: Page[],
  sources: string[] = [],
): Promise<Page[]> {
  return Promise.all(read.homes.map((home, i) => page(read, home, signal, refresh, sources, previous?.[i])));
}

export function nextRead(pages: Page[], attempt: number, now: number) {
  let delay = 120_000;

  for (const { sources } of pages)
    for (const { status } of sources) {
      if (!status) continue;

      if (attempt < 10 && (status.refreshing || status.state === "refreshing"))
        delay = Math.min(delay, 2_000 * 2 ** attempt, 15_000);

      for (const at of [status.retryAt, ...status.diagnostics.map((d) => d.retryAt)]) {
        if (at && timestampMs(at) > now) delay = Math.min(delay, Math.max(5000, timestampMs(at) - now + 1500));
      }
    }

  return delay;
}

export interface Entry {
  key: string;
  item: Item;
  home: Home;
}

export function groups(pages: Page[]) {
  const sections = new Map<string, { key: string; title: string; data: Entry[] }>();

  for (const { home, items } of pages)
    for (const item of items) {
      const source = "source" in item ? item.source : undefined;
      const key = [home.id, source?.sourceId ?? item.repositoryName, source?.tenantKey].join("\n");

      const title = [source ? accountName(source) : item.repositoryName, pages.length > 1 || home.id ? home.label : ""]
        .filter(Boolean)
        .join(" · ");

      const section: { key: string; title: string; data: Entry[] } = sections.get(key) ?? { key, title, data: [] };
      section.data.push({ home, item, key: home.id + "\n" + itemId(item) });
      sections.set(key, section);
    }

  const names = new Set<string>();
  const repeated = new Set<string>();

  for (const section of sections.values()) {
    if (names.has(section.title)) repeated.add(section.title);
    names.add(section.title);
  }

  for (const section of sections.values()) {
    if (!repeated.has(section.title)) continue;
    const [, source, tenant] = section.key.split("\n");
    section.title += " · " + [tenant, source].filter(Boolean).join(" · ");
  }

  return [...sections.values()];
}
