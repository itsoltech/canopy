import { create } from "@bufbuild/protobuf";
import { connectors, moduleLists } from "@canopy/contracts";
import { compareModuleRows } from "../module-lists/source-pages.ts";
import { issueDate, type IssuePage, type ListedIssue } from "./issue-providers/list-common.ts";
import { matchIssueWorkspaces, type IssueWorkspace } from "./issue-workspaces.ts";
import type { IssueSource } from "./owner-issue-sources.ts";

export interface ReadIssuePage {
  source: IssueSource;
  page: IssuePage;
}

function sourceFor({ source, page }: ReadIssuePage) {
  return create(connectors.IssueListSourceSchema, { ...source.source, ...page.tenant });
}

export function issueStatuses(pages: readonly ReadIssuePage[], now: number) {
  return pages.map((entry) => {
    const source = sourceFor(entry);
    const { state, detail, retryAt } = entry.page;
    const verifiedAt = state === "ready" || state === "partial" ? issueDate(new Date(now).toISOString()) : undefined;

    return create(connectors.IssueSourceStatusSchema, {
      source,
      status: create(moduleLists.ModuleSourceStateSchema, {
        sourceId: source.sourceId,
        label: source.tenantLabel || source.label,
        state,
        detail: detail ?? "",
        retryAt,
        verifiedAt,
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
    updatedAt: issueDate(item.updated),
    assigneeKey: item.assigneeKey,
    assigneeLabel: item.assigneeLabel,
    source,
    workspaces,
  });
}
