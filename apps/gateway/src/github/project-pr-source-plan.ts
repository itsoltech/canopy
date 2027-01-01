import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import type { SourceCollectionKey } from "../module-lists/source-collections.ts";
import type { ProjectPrFences, RepositoryScope } from "./project-pr-access.ts";
import type { ProjectPrPage } from "./project-pr-page.ts";
import type { NativePrBrowse } from "./project-pr-query.ts";
import { prBrowseState, type ProjectPrState } from "./project-pr-state.ts";

type Fence = ReturnType<ProjectPrFences["capture"]>;

export type ReadPage = ProjectPrPage & { cachedAt?: number; stale?: boolean; refreshing?: boolean };

export const projectPrSourceLimit = 24;

export interface ProjectPrSource {
  repository: string;
  sourceId: string;
  repositoryKey: string;
  label: string;
  workspaces: RepositoryScope["workspaces"];
  generation: string;
  access:
    | { kind: "native"; read: NativePrBrowse; fence: Fence }
    | { kind: "mcp"; id: string; revision: string; epoch: number }
    | { kind: "unavailable"; diagnostic: SourceDiagnostic };
  authorize: () => Promise<void>;
}

export interface ReadOptions {
  owner: string;
  scope: string;
  state: ProjectPrState;
  refresh: boolean;
  refreshSourceIds: readonly string[];
  links?: ReadonlyMap<string, readonly { number: number }[]>;
}

const setupStates: Partial<Record<SourceDiagnostic["reason"], string>> = {
  source_limit: "partial",
  catalogue_refreshing: "refreshing",
  repository_not_installed: "installation_required",
  repository_not_selected: "installation_required",
  installation_suspended: "installation_required",
  account_disconnected: "account_required",
  account_selection_required: "account_required",
};

function setupPage(issue: SourceDiagnostic): ReadPage {
  const reason = issue.reason;

  const state = setupStates[reason] ?? "unavailable";

  return { items: [], state, diagnostics: [issue], refreshing: state === "refreshing" };
}

export interface SourceRead {
  source: ProjectPrSource;
  key: SourceCollectionKey;
  browseKey: SourceCollectionKey;
  numbers: number[] | undefined;
  force: boolean;
}

export function projectPrReads(sources: readonly ProjectPrSource[], options: ReadOptions) {
  const selected = new Set(options.refreshSourceIds);
  let candidates = 0;

  return sources.map((source): SourceRead | { source: ProjectPrSource; page: ReadPage } => {
    if (source.access.kind === "unavailable") return { source, page: setupPage(source.access.diagnostic) };

    if ((source.access.kind !== "mcp" || !options.links) && candidates++ >= projectPrSourceLimit)
      return {
        source,
        page: setupPage(
          diagnostic("source_limit", {
            subject: source.repository,
            unit: "sources",
            omittedCount: 1,
          }),
        ),
      };

    const browse = source.access.kind === "native" ? prBrowseState(options.state) : options.state;
    const account = source.access.kind === "native" ? source.access.read.access.account_id : source.sourceId;
    const base = JSON.stringify([options.scope, source.sourceId, browse]);
    const browseKey = { owner: options.owner, account, scopeKey: base };

    const numbers =
      options.links
        ?.get(`${source.repository}:${source.repositoryKey}`)
        ?.map((row) => row.number)
        .sort((a, b) => a - b) ?? [];

    const key = options.links
      ? { ...browseKey, scopeKey: JSON.stringify([options.scope, source.sourceId, "linked", numbers]) }
      : browseKey;

    if (options.links && source.access.kind === "mcp")
      return {
        source,
        page: {
          state: "partial",
          items: [],
          diagnostics: [
            diagnostic("filter_unsupported", {
              subject: source.repository,
              filters: ["linked_only"],
            }),
          ],
        },
      };

    if (options.links && !numbers.length)
      return {
        source,
        page: { state: "ready", items: [], supportedFilters: ["state", "query", "repository", "linked_only"] },
      };

    return {
      source,
      key,
      browseKey,
      numbers: options.links ? numbers : undefined,
      force: selected.size ? selected.has(source.sourceId) : options.refresh,
    };
  });
}
