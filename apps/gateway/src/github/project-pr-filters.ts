import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { github, moduleLists } from "@canopy/contracts";
import { diagnostic, toProtoSourceState } from "../module-lists/diagnostics.ts";
import { compareModuleRows } from "../module-lists/source-pages.ts";
import { prSourceKind, type ProjectPrSources, type ProjectPrSource } from "./project-pr-sources.ts";
import type { ProjectPrPage } from "./project-pr-page.ts";
import { projectPrLinkKey } from "./store-pr-thread-links.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Option, Schema } from "effect";
import type { ProjectPrItem } from "./project-pr-query.ts";
import { ProjectPrState } from "./project-pr-state.ts";
import { repositoryName } from "./repository-accounts.ts";

const Involvement = Schema.Literals(["all", "authored", "assigned", "review_requested", "any_mine"]);
const Review = Schema.Literals(["all", "approved", "changes_requested", "review_required", "none", "unknown"]);
const Checks = Schema.Literals(["all", "success", "failure", "error", "pending", "expected", "none", "unknown"]);

function choose<T extends string>(schema: Schema.Decoder<T>, value: string, label: string) {
  const parsed = Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value));

  if (!parsed) throw new ConnectError(`Choose a valid pull request ${label}.`, Code.InvalidArgument);

  return parsed;
}

export function projectPrFilters(request: github.ListProjectPullRequestsRequest) {
  const { cursor, refresh, refreshSourceIds, linkedOnly } = request;
  const query = request.query.trim().toLowerCase();

  if (query.length > 256) throw new ConnectError("Enter a query of up to 256 characters.", Code.InvalidArgument);

  if (cursor && (refresh || refreshSourceIds.length))
    throw new ConnectError("Refresh without a pull request list cursor.", Code.InvalidArgument);

  return {
    state: choose(ProjectPrState, request.state || "open", "state"),
    involvement: choose(Involvement, request.involvement || "all", "involvement"),
    reviewStatus: choose(Review, request.reviewStatus || "all", "review status"),
    checksStatus: choose(Checks, request.checksStatus || "all", "checks status"),
    linkedOnly,
    repository: request.repository ? repositoryName(request.repository.trim()).toLowerCase() : "",
    query,
  };
}

export type ProjectPrFilters = ReturnType<typeof projectPrFilters>;

const mineFields = {
  authored: "viewer_authored",
  assigned: "viewer_assigned",
  review_requested: "viewer_review_requested",
};

const mineRelations = ["authored", "assigned", "review_requested"] as const;

const status = (row: ProjectPrItem, field: string, actual: string, empty: string) =>
  row.unknownFields?.includes(field) ? "unknown" : actual === empty ? "none" : actual;

export function projectPrMatches(row: ProjectPrItem, repository: string, filters: ProjectPrFilters) {
  if (filters.state !== "all" && row.state !== filters.state) return false;

  if (filters.query && !`${repository}#${row.number} ${row.title} ${row.author}`.toLowerCase().includes(filters.query))
    return false;

  return (
    (filters.involvement === "all" ||
      (filters.involvement === "any_mine"
        ? !!row.viewerRelations?.length
        : !!row.viewerRelations?.includes(filters.involvement))) &&
    (filters.reviewStatus === "all" ||
      filters.reviewStatus === status(row, "review_decision", row.reviewDecision, "")) &&
    (filters.checksStatus === "all" ||
      filters.checksStatus === status(row, "checks_state", row.checksState, "unavailable"))
  );
}

export function activePrMetadataFilters(filters: ProjectPrFilters, supported: readonly string[]) {
  const mine = filters.involvement;

  const allowsMine =
    mine === "any_mine"
      ? mineRelations.some((mode) => supported.includes(`involvement:${mode}`))
      : supported.includes(`involvement:${mine}`);

  return [
    ...(mine !== "all" && !allowsMine ? ["involvement"] : []),
    ...(filters.reviewStatus !== "all" && filters.reviewStatus !== "unknown" && !supported.includes("review_status")
      ? ["review_status"]
      : []),
    ...(filters.checksStatus !== "all" && filters.checksStatus !== "unknown" && !supported.includes("checks_status")
      ? ["checks_status"]
      : []),
  ];
}

export function unprovenPrFilters(filters: ProjectPrFilters, rows: readonly ProjectPrItem[]) {
  return [
    ...(filters.involvement !== "all" &&
    rows.some((row) => {
      const mode = filters.involvement;

      return mode === "any_mine"
        ? !row.viewerRelations?.length &&
            mineRelations.some((relation) => row.unknownFields?.includes(mineFields[relation]))
        : mode !== "all" && row.unknownFields?.includes(mineFields[mode]);
    })
      ? ["involvement"]
      : []),
    ...(filters.reviewStatus !== "all" &&
    filters.reviewStatus !== "unknown" &&
    rows.some((row) => row.unknownFields?.includes("review_decision"))
      ? ["review_status"]
      : []),
    ...(filters.checksStatus !== "all" &&
    filters.checksStatus !== "unknown" &&
    rows.some((row) => row.unknownFields?.includes("checks_state"))
      ? ["checks_status"]
      : []),
  ];
}

type SourcePage = Awaited<ReturnType<ProjectPrSources["read"]>>[number];

const rowLimit = 1_500;

function rowsIn(page: ProjectPrPage, source: ProjectPrSource, filters: ProjectPrFilters) {
  const workspaces = source.workspaces.map((row) =>
    create(moduleLists.ModuleWorkspaceSchema, {
      projectId: row.project_id,
      workspaceId: row.workspace_id,
      workerId: row.worker_id,
      projectLabel: row.project_label,
      workspaceLabel: row.workspace_label,
    }),
  );

  return page.items
    .filter((item) => projectPrMatches(item, source.repository, filters))
    .map((row) =>
      create(github.ProjectPullRequestRowSchema, {
        ...row,
        updatedAt: timestampFromDate(row.updatedAt),
        repositoryName: source.repository,
        repositoryKey: source.repositoryKey,
        sourceId: source.sourceId,
        accessKind: prSourceKind(source),
        workspaces,
      }),
    );
}

export function mergeRows(pages: SourcePage[], filters: ProjectPrFilters) {
  const rows = new Map<string, github.ProjectPullRequestRow>();

  for (const { source, page } of pages)
    for (const row of rowsIn(page, source, filters)) {
      const key = projectPrLinkKey(row.repositoryName, row.number);

      if (!rows.has(key)) rows.set(key, row);
    }

  const sorted = [...rows.values()].sort((a, b) =>
    compareModuleRows(
      a.updatedAt,
      b.updatedAt,
      projectPrLinkKey(a.repositoryName, a.number),
      projectPrLinkKey(b.repositoryName, b.number),
    ),
  );

  const clipped = Map.groupBy(sorted.slice(rowLimit), (row) => row.sourceId);

  return { items: sorted.slice(0, rowLimit), clipped };
}

export function sourceStatus(
  { source, page }: SourcePage,
  filters: ProjectPrFilters,
  clipped: ReadonlyMap<string, readonly github.ProjectPullRequestRow[]>,
  linkedCap: boolean,
) {
  const diagnostics = [...(page.diagnostics ?? [])];
  const subject = source.repository;
  const supported = page.supportedFilters ?? [];
  const omitted = clipped.get(source.sourceId)?.length ?? 0;
  let state = page.state;

  if (page.verifiedAt) {
    const unsupported = activePrMetadataFilters(filters, supported);
    const unknown = unprovenPrFilters(filters, page.items).filter((entry) => !unsupported.includes(entry));

    if (unsupported.length) {
      const viewer = unsupported.includes("involvement") && !page.viewerLogin;
      diagnostics.push(diagnostic(viewer ? "viewer_unknown" : "filter_unsupported", { subject, filters: unsupported }));
    }

    if (unknown.length)
      diagnostics.push(diagnostic("metadata_unavailable", { subject, unit: "fields", filters: unknown }));

    if ((unknown.length || unsupported.length) && state === "ready") state = "partial";
  }

  if (omitted || (linkedCap && source.access.kind === "native")) {
    diagnostics.push(diagnostic("row_limit", { subject, unit: "rows", ...(omitted && { omittedCount: omitted }) }));

    if (state === "ready") state = "partial";
  }

  return create(github.ProjectPullRequestSourceSchema, {
    repositoryName: source.repository,
    accessKind: prSourceKind(source),
    status: toProtoSourceState({
      sourceId: source.sourceId,
      label: source.label,
      ...page,
      state,
      diagnostics,
    }),
    viewerLogin: page.viewerLogin ?? "",
    supportedFilters: supported,
  });
}
