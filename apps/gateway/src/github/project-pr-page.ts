import { timestampFromDate, timestampMs, type Timestamp } from "@bufbuild/protobuf/wkt";
import { ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import type { GitHubPullRequests } from "./pull-requests.ts";
import type { ProjectPrNativeAccess } from "./store-project-repositories.ts";
import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import { GitHubHttpFailure, githubDiagnosticReason, repositoryDenied } from "./http-failure.ts";
import { cachedRepositoryPages } from "./module-list-cache.ts";
import type { RepositoryBatch } from "./module-repository-batch.ts";
import {
  batchControl,
  batchScope,
  repositoryBatchSlice,
  type NativePrBrowse,
  type NativePrLinked,
  type NativePrWave,
  canonicalPrUrl,
  invalidPrResponse,
  nativeWaveGroups,
  parseLinkedPrs,
  parsePrBrowse,
  prBrowseFields,
  prLinkedFields,
  prLogin,
  prPageSize,
  prUnknownFields,
  type ProjectPrItem,
} from "./project-pr-query.ts";
import { projectPrStates, type ProjectPrBrowseState } from "./project-pr-state.ts";

export { verifyNativeProjectPr } from "./project-pr-access.ts";

export { canonicalPrUrl, type ProjectPrItem } from "./project-pr-query.ts";

export interface ProjectPrPage {
  items: ProjectPrItem[];
  state: string;
  verifiedAt?: Timestamp;
  retryAt?: Timestamp;
  detail?: string;
  diagnostics?: SourceDiagnostic[];
  viewerLogin?: string;
  supportedFilters?: string[];
}

const RestPage = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      number: Schema.Int,
      title: Schema.String,
      state: Schema.Literals(["open", "closed"]),
      draft: Schema.optional(Schema.Boolean),
      merged_at: Schema.optional(Schema.NullOr(Schema.String)),
      base: Schema.Struct({ repo: Schema.Struct({ id: Schema.Number }) }),
      user: Schema.NullOr(Schema.Struct({ login: Schema.String })),
      updated_at: Schema.String,
    }),
  ),
});

async function nativeRestPage(
  prs: GitHubPullRequests,
  access: ProjectPrNativeAccess,
  state: ProjectPrBrowseState,
  control: {
    signal: AbortSignal;
    deadline: number;
    force: boolean;
    background?: boolean;
    authorize: () => Promise<void>;
  },
): Promise<ProjectPrPage> {
  const { signal, deadline, force, authorize } = control;
  const repositoryName = access.repository_name;

  const query = new URLSearchParams({
    state: projectPrStates[state].rest,
    sort: "updated",
    direction: "desc",
    per_page: String(prPageSize),
    page: "1",
  });

  const result = await prs.client.read(
    access.account_id,
    {
      key: `project-pr-rest:${access.mapping_revision}:${query}`,
      path: `/repos/${repositoryName}/pulls?${query}`,
      ttl: 30_000,
      priority: control.background ? "background" : "continuation",
      repoScope: { repositoryId: access.repository_id, repositoryName },
      signal,
      deadline,
      authorize,
      project: async (value) => {
        const { items } = Schema.decodeUnknownSync(RestPage)(value);

        if (items.some((row) => String(row.base.repo.id) !== access.repository_id))
          throw new GitHubHttpFailure(403, 0, undefined, "repository_identity_changed");

        return value;
      },
    },
    force,
  );

  const items = Schema.decodeUnknownSync(RestPage)(result.payload)
    .items.slice(0, prPageSize)
    .flatMap((row) => {
      const updatedAt = new Date(row.updated_at);

      if (row.number < 1 || row.number > 2_147_483_647 || !Number.isFinite(+updatedAt)) return [];
      const prState = row.merged_at ? "merged" : row.state === "open" && row.draft ? "draft" : row.state;

      return [
        {
          number: row.number,
          url: canonicalPrUrl(repositoryName, row.number),
          title: row.title.slice(0, 512),
          state: prState,
          author: row.user?.login.slice(0, 100) ?? "",
          updatedAt,
          checksState: "unavailable",
          reviewDecision: "",
          unknownFields: prUnknownFields,
        },
      ];
    });

  return {
    items,
    state: "partial",
    diagnostics: [
      diagnostic("metadata_unavailable", { subject: repositoryName, unit: "fields" }),
      diagnostic("page_limit", { subject: repositoryName, unit: "pages", affectedCount: 1 }),
    ],
    verifiedAt: timestampFromDate(new Date(result.verified_at ?? prs.accounts.http.now())),
    supportedFilters: ["state", "query", "repository", "linked_only"],
  };
}

const failureStates: Partial<Record<SourceDiagnostic["reason"], string>> = {
  rate_limited: "rate_limited",
  reconnect_required: "account_required",
};

export function projectPrFailure(
  cause: unknown,
  repository: string,
  reason = githubDiagnosticReason(cause),
): ProjectPrPage {
  const failure = cause instanceof ConnectError ? cause.cause : cause;
  const retryAt = failure instanceof GitHubHttpFailure ? failure.retryAt || undefined : undefined;
  const state = failureStates[reason] ?? "unavailable";

  return { items: [], state, diagnostics: [diagnostic(reason, { subject: repository, retryAt })] };
}

const baseFilters = ["state", "query", "repository"];

export const nativePrFilters = [
  ...baseFilters,
  "linked_only",
  "involvement:authored",
  "involvement:assigned",
  "involvement:review_requested",
  "review_status",
  "checks_status",
];

function nativePrPage(
  access: ProjectPrNativeAccess,
  items: ProjectPrItem[],
  verifiedAt: number,
  diagnostics: SourceDiagnostic[],
): ProjectPrPage {
  const viewerLogin = prLogin(access.viewer_login);

  if (items.some((item) => item.unknownFields?.length))
    diagnostics.push(diagnostic("metadata_unavailable", { subject: access.repository_name, unit: "fields" }));

  return {
    items,
    state: diagnostics.some((entry) => entry.reason !== "metadata_unavailable") ? "partial" : "ready",
    diagnostics,
    viewerLogin,
    supportedFilters: viewerLogin
      ? nativePrFilters
      : nativePrFilters.filter(
          (filter) => filter !== "involvement:assigned" && filter !== "involvement:review_requested",
        ),
    verifiedAt: timestampFromDate(new Date(verifiedAt)),
  };
}

function nativeBatch(prs: GitHubPullRequests, wave: NativePrWave, request: RepositoryBatch) {
  return wave.cacheOnly ? cachedRepositoryPages(prs.client, request) : prs.client.readBatch(request);
}

async function nativeBrowseBatch(
  prs: GitHubPullRequests,
  reads: readonly NativePrBrowse[],
  wave: NativePrWave,
): Promise<{ page: ProjectPrPage; next?: string; fallback?: boolean }[]> {
  const first = reads[0];

  if (!first) return [];
  const { state, after } = first;

  const results = await nativeBatch(prs, wave, {
    ...batchControl(first, wave),
    scopeKey: batchScope(first, `pr-browse-v2:${state}`),
    repositories: reads.map((read) => ({
      ...repositoryBatchSlice(read),
      variables: { states: projectPrStates[read.state].graph, ...(read.after && { after: read.after }) },
    })),
    fields: prBrowseFields,
    variableTypes: { states: "[PullRequestState!]", after: "String" },
    operation: "CanopyProjectPullRequests",
    priority: first.background ? "background" : after ? "continuation" : "listFirstPage",
  });

  return reads.map(({ access, after }, i) => {
    const name = access.repository_name;

    try {
      const result = results[i];

      if (!result) throw invalidPrResponse();

      if (!result.ok) throw result.error;
      const parsed = parsePrBrowse(result.source.payload, name, access.viewer_login);
      const next = parsed.next && parsed.next !== after && parsed.next.length <= 1_024 ? parsed.next : "";
      const diagnostics: SourceDiagnostic[] = [];

      if (parsed.incomplete) diagnostics.push(diagnostic("invalid_response", { subject: name }));

      if (!parsed.validPageInfo || (parsed.hasNext && !next))
        diagnostics.push(diagnostic("pagination_incomplete", { subject: name, unit: "pages" }));
      else if (after && parsed.hasNext)
        diagnostics.push(diagnostic("page_limit", { subject: name, unit: "pages", affectedCount: 2 }));

      return {
        page: nativePrPage(access, parsed.items, result.verifiedAt, diagnostics),
        ...(parsed.validPageInfo && parsed.hasNext && next && !after && { next }),
      };
    } catch (cause) {
      const reason = githubDiagnosticReason(cause);
      const fallback = !after && reason === "invalid_response";

      return { page: projectPrFailure(cause, name, reason), fallback };
    }
  });
}

async function nativeLinkedBatch(
  prs: GitHubPullRequests,
  reads: readonly NativePrLinked[],
  wave: NativePrWave,
): Promise<ProjectPrPage[]> {
  const first = reads[0];

  if (!first) return [];

  const variableTypes: NonNullable<RepositoryBatch["variableTypes"]> = Object.fromEntries(
    first.numbers.map((_, i) => [`number${i}`, "Int!"]),
  );

  const results = await nativeBatch(prs, wave, {
    ...batchControl(first, wave),
    scopeKey: batchScope(first, "pr-linked-v2"),
    repositories: reads.map((read) => ({
      ...repositoryBatchSlice(read),
      variables: Object.fromEntries(read.numbers.map((number, i) => [`number${i}`, number])),
    })),
    fields: prLinkedFields(first.numbers.length),
    variableTypes,
    operation: "CanopyProjectLinkedPullRequests",
    priority: first.background ? "background" : "listFirstPage",
  });

  return reads.map(({ access, numbers }, i) => {
    const name = access.repository_name;
    const result = results[i];

    if (!result?.ok) return projectPrFailure(result?.error ?? invalidPrResponse(), name);
    const parsed = parseLinkedPrs(result.source.payload, name, access.viewer_login, numbers);
    const diagnostics = parsed.incomplete ? [diagnostic("invalid_response", { subject: name })] : [];

    return nativePrPage(access, parsed.items, result.verifiedAt, diagnostics);
  });
}

export function projectPrAccessLost(page: ProjectPrPage) {
  return page.diagnostics?.some(
    (entry) =>
      repositoryDenied(entry.reason) ||
      ["reconnect_required", "account_disconnected", "scope_missing", "tool_unavailable"].includes(entry.reason),
  );
}

export function mergePrPages(first: ProjectPrPage, second: ProjectPrPage): ProjectPrPage {
  if (!second.verifiedAt && projectPrAccessLost(second)) return second;

  const items = new Map(first.items.map((row) => [row.number, row]));

  for (const row of second.items) if (!items.has(row.number)) items.set(row.number, row);

  const verifiedAt =
    first.verifiedAt && second.verifiedAt
      ? timestampMs(first.verifiedAt) <= timestampMs(second.verifiedAt)
        ? first.verifiedAt
        : second.verifiedAt
      : (first.verifiedAt ?? second.verifiedAt);

  return {
    ...first,
    ...(verifiedAt && { verifiedAt }),
    items: [...items.values()],
    state: first.state === "ready" && second.state === "ready" ? "ready" : "partial",
    diagnostics: [...(first.diagnostics ?? []), ...(second.diagnostics ?? [])],
  };
}

export interface NativePrJob {
  signal: AbortSignal;
  progress?: (page: ProjectPrPage) => void;
  finish: (page: ProjectPrPage) => void;
  fail?: (cause: unknown) => void;
}

export async function runNativePrBrowse(
  prs: GitHubPullRequests,
  jobs: Map<NativePrBrowse, NativePrJob>,
  control: NativePrWave,
) {
  const pending = new Map<NativePrBrowse, { job: NativePrJob; first: ProjectPrPage }>();
  const fallback: (() => Promise<void>)[] = [];
  await Promise.all(
    nativeWaveGroups([...jobs.keys()]).map(async (group) => {
      try {
        const result = await nativeBrowseBatch(prs, group, control);
        const sharedFailure = result.length > 1 && result.every((outcome) => outcome.fallback);

        for (const [index, read] of group.entries()) {
          const job = jobs.get(read);
          const outcome = result[index];

          if (!job || !outcome) continue;

          if (outcome.next) {
            job.progress?.(outcome.page);
            pending.set({ ...read, after: outcome.next }, { job, first: outcome.page });
          } else if (!control.cacheOnly && outcome.fallback && !sharedFailure)
            fallback.push(async () => {
              try {
                job.finish(
                  await nativeRestPage(prs, read.access, read.state, {
                    ...control,
                    signal: AbortSignal.any([control.signal, job.signal]),
                    force: read.force,
                    ...(read.background && { background: true }),
                    authorize: read.authorize,
                  }),
                );
              } catch (cause) {
                job.finish(projectPrFailure(cause, read.access.repository_name));
              }
            });
          else job.finish(outcome.page);
        }
      } catch (cause) {
        for (const read of group) jobs.get(read)?.fail?.(cause);
      }
    }),
  );

  await Promise.all([
    ...nativeWaveGroups([...pending.keys()]).map(async (group) => {
      const results = await nativeBrowseBatch(prs, group, control).catch((cause) =>
        group.map((read) => ({ page: projectPrFailure(cause, read.access.repository_name) })),
      );

      for (const [i, read] of group.entries()) {
        const current = pending.get(read);
        const next = results[i];

        if (!current || !next) continue;

        // A previous continuation can remain in SQLite while a newer first page is being refreshed.
        if (
          control.cacheOnly &&
          current.first.verifiedAt &&
          next.page.verifiedAt &&
          timestampMs(next.page.verifiedAt) < timestampMs(current.first.verifiedAt)
        )
          continue;
        current.job.finish(mergePrPages(current.first, next.page));
      }
    }),
    ...fallback.map((read) => read()),
  ]);
}

export async function runNativePrLinked(
  prs: GitHubPullRequests,
  reads: NativePrLinked[],
  jobs: Map<NativePrLinked, NativePrJob>,
  control: NativePrWave,
) {
  const chunks = Map.groupBy(reads, (read) => jobs.get(read));
  const settled = new Map<NativePrJob, ProjectPrPage[]>();

  await Promise.all(
    nativeWaveGroups(reads).map(async (group) => {
      const pages = await nativeLinkedBatch(prs, group, control).catch((cause) =>
        group.map((read) => projectPrFailure(cause, read.access.repository_name)),
      );

      for (const [i, read] of group.entries()) {
        const job = jobs.get(read);
        const page = pages[i];

        if (!job || !page) continue;
        const previous = settled.get(job) ?? [];
        previous.push(page);
        settled.set(job, previous);

        if (previous.length === chunks.get(job)?.length) job.finish(mergeLinkedPages(previous));
      }
    }),
  );
}

function mergeLinkedPages(pages: ProjectPrPage[]) {
  const denied = pages.find(projectPrAccessLost);

  if (denied) return denied;
  const first = pages.find((page) => page.verifiedAt) ?? pages[0];

  return pages.reduce(
    (merged, page) => (page === first ? merged : mergePrPages(merged, page)),
    first ?? { items: [], state: "unavailable" },
  );
}
