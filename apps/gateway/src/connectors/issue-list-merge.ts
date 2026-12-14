import { clone, create } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { diagnostic, toProtoSourceState } from "../module-lists/diagnostics.ts";
import { compareModuleRows } from "../module-lists/source-pages.ts";
import { issueDate, type IssuePage, type ListedIssue } from "./issue-providers/list-common.ts";
import { matchIssueWorkspaces, type IssueWorkspace } from "./issue-workspaces.ts";
import type { ModuleSnapshots } from "../module-lists/snapshot.ts";
import { availableIssueRepositories, type IssueScope, type IssueSource } from "./owner-issue-sources.ts";

/** Freshness of the data a source contributed. Pending and failed reads have no verified time. */
export interface IssueSourceMeta {
  verifiedAt?: number | undefined;
  cachedAt?: number | undefined;
  stale: boolean;
  refreshing: boolean;
}

export interface ReadIssuePage {
  source: IssueSource;
  page: IssuePage;
  meta: IssueSourceMeta;
}

export const noSourceMeta: IssueSourceMeta = { stale: false, refreshing: false };

function sourceFor({ source, page }: Pick<ReadIssuePage, "source" | "page">) {
  return create(connectors.IssueListSourceSchema, {
    ...source.source,
    ...page.tenant,
    viewerKey: page.viewerKey ?? "",
    viewerLabel: page.viewerLabel ?? "",
  });
}

function statusKey(source: Pick<connectors.IssueListSource, "sourceId" | "tenantKey"> | undefined) {
  return JSON.stringify([source?.sourceId ?? "", source?.tenantKey ?? ""]);
}

/** Rows beyond the merged cap, counted against the source that represents each row. */
export function rowLimitOmissions(omitted: readonly connectors.IssueListItem[]) {
  const counts = new Map<string, number>();

  for (const row of omitted) counts.set(statusKey(row.source), (counts.get(statusKey(row.source)) ?? 0) + 1);

  return counts;
}

export function issueStatuses(pages: readonly ReadIssuePage[], omissions: ReadonlyMap<string, number> = new Map()) {
  const noted = new Set<string>();

  return pages.map((entry) => {
    const source = sourceFor(entry);
    const { page, meta } = entry;
    const key = statusKey(source);
    const omittedCount = noted.has(key) ? undefined : omissions.get(key);
    const diagnostics = [...(page.diagnostics ?? [])];
    let state = page.state;

    if (omittedCount) {
      noted.add(key);
      diagnostics.push(diagnostic("row_limit", { unit: "rows", omittedCount }));

      if (state === "ready") state = "partial";
    }

    const hasData = state === "ready" || state === "partial";

    return create(connectors.IssueSourceStatusSchema, {
      source,
      supportedFilters: page.supportedFilters ?? [],
      status: toProtoSourceState({
        sourceId: source.sourceId,
        label: source.tenantLabel || source.label,
        state,
        diagnostics,
        stale: meta.stale,
        refreshing: meta.refreshing,
        ...(page.retryAt && { retryAt: page.retryAt }),
        ...(hasData && meta.verifiedAt !== undefined && { verifiedAt: meta.verifiedAt }),
        ...(meta.cachedAt !== undefined && { cachedAt: meta.cachedAt }),
      }),
    });
  });
}

export function mergeIssues(
  pages: readonly ReadIssuePage[],
  workspaces: readonly IssueWorkspace[],
  repoAliases: ReadonlyMap<string, string>,
) {
  const rows = new Map<string, connectors.IssueListItem>();

  for (const entry of pages) {
    const source = sourceFor(entry);
    const grants = new Set(entry.source.grantedProjects);

    for (const item of entry.page.items) {
      const key = canonicalKey(item, repoAliases);
      const row = rows.get(key);
      const matches = matchIssueWorkspaces(item, source, workspaces, grants);

      if (row?.source) {
        const prefer = source.kind === "native" && row.source.kind !== "native";
        const primary = prefer ? projection(item, key, source, []) : row;
        const alternate = prefer ? row.source : source;
        const otherSources = [...row.otherSources, alternate];
        primary.otherSources = otherSources.filter(
          (candidate, index) =>
            !sameSource(candidate, primary.source) && otherSources.findIndex((a) => sameSource(a, candidate)) === index,
        );
        const pairs = [...row.workspaces, ...matches];

        primary.workspaces = pairs.filter(
          (pair, index) =>
            pairs.findIndex(
              (candidate) =>
                candidate.sourceId === pair.sourceId &&
                candidate.workspace?.workspaceId === pair.workspace?.workspaceId,
            ) === index,
        );
        rows.set(key, primary);
      } else rows.set(key, projection(item, key, source, matches));
    }
  }

  return [...rows.values()].sort((a, b) => compareModuleRows(a.updatedAt, b.updatedAt, a.canonicalKey, b.canonicalKey));
}

function sameSource(a: connectors.IssueListSource, b: connectors.IssueListSource | undefined) {
  return a.sourceId === b?.sourceId && a.tenantKey === b.tenantKey;
}

function canonicalKey(item: ListedIssue, repoAliases: ReadonlyMap<string, string>) {
  const alias = item.repository && repoAliases.get(item.repository);

  return alias && !item.repositoryId ? `github:github.com:${alias}:${item.url.split("/").at(-1)}` : item.canonicalKey;
}

function projection(
  item: ListedIssue,
  canonicalKey: string,
  source: connectors.IssueListSource,
  workspaces: connectors.IssueWorkspaceMatch[],
) {
  return create(connectors.IssueListItemSchema, {
    canonicalKey,
    key: item.key,
    title: item.title,
    url: item.url,
    description: item.description,
    state: item.state,
    status: item.status ?? "",
    priority: item.priority ?? "",
    createdAt: issueDate(item.created),
    updatedAt: issueDate(item.updated),
    assigneeKey: item.assigneeKey,
    assigneeLabel: item.assigneeLabel,
    authorKey: item.authorKey ?? "",
    authorLabel: item.authorLabel ?? "",
    repositoryName: item.repositoryName ?? "",
    repositoryKey: item.repositoryKey ?? "",
    ...(item.viewerIsAuthor !== undefined && { viewerIsAuthor: item.viewerIsAuthor }),
    source,
    workspaces,
  });
}

/** History is attached only to the response copy, never to the rows retained by a cursor. */
export function issueListResponse(
  page: ReturnType<ModuleSnapshots<connectors.IssueListItem, connectors.IssueSourceStatus>["start"]>,
  scope: IssueScope,
) {
  return clone(
    connectors.ListIssuesResponseSchema,
    create(connectors.ListIssuesResponseSchema, {
      ...page,
      listContractVersion: 2,
      availableRepositories: availableIssueRepositories(scope),
    }),
  );
}
