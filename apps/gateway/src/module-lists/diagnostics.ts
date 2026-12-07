import { create, isMessage } from "@bufbuild/protobuf";
import { type Timestamp, timestampFromMs, TimestampSchema } from "@bufbuild/protobuf/wkt";
import { moduleLists } from "@canopy/contracts";

export type DiagnosticAction =
  | ""
  | "retry"
  | "narrow_scope"
  | "connect_github"
  | "reconnect_connector"
  | "select_account"
  | "manage_installation"
  | "install_app"
  | "authorize_sso"
  | "open_repository"
  | "open_projects"
  | "review_tools"
  | "remove_filter"
  | "update_computer";

export type DiagnosticUnit =
  | ""
  | "sources"
  | "repositories"
  | "sites"
  | "projects"
  | "pages"
  | "rows"
  | "fields"
  | "requests";

const reasons = {
  repository_not_installed: [0, "The GitHub App is not installed for this repository.", "install_app"],
  repository_not_selected: [0, "The GitHub App does not have access to this repository.", "manage_installation"],
  installation_suspended: [0, "This GitHub App installation is suspended.", "manage_installation"],
  account_selection_required: [0, "Select a GitHub account for this repository.", "select_account"],
  account_disconnected: [0, "Connect an account to read this source.", ""],
  sso_required: [0, "Your GitHub organization requires SSO authorization.", "authorize_sso"],
  permission_denied: [0, "The connected account does not have permission to read this source.", ""],
  repository_not_found_or_inaccessible: [0, "GitHub could not find this repository or grant access to it.", ""],
  repository_identity_changed: [0, "The repository no longer matches the configured repository.", "open_projects"],
  reconnect_required: [0, "Reconnect the account to restore access to this source.", "reconnect_connector"],
  scope_missing: [0, "The connected account is missing a required permission.", "reconnect_connector"],
  catalogue_unverified: [0, "Access to this source has yet to be verified.", "retry"],
  catalogue_refreshing: [0, "Canopy is checking access to this source.", ""],
  tool_unavailable: [0, "This connector does not offer a read-only tool for the list.", "review_tools"],
  rate_limited: [1, "The provider is limiting requests. Try again later.", "retry"],
  deadline_exceeded: [1, "The source did not finish responding in time.", "retry"],
  capacity_busy: [1, "Canopy is busy loading other sources. Try again shortly.", "retry"],
  upstream_unavailable: [1, "The provider is temporarily unavailable.", "retry"],
  page_limit: [2, "The list reached its page limit.", "narrow_scope"],
  source_limit: [2, "The list reached its source limit.", "narrow_scope"],
  repository_limit: [2, "The list reached its repository limit.", "narrow_scope"],
  site_limit: [2, "The list reached its site limit.", "narrow_scope"],
  project_limit: [2, "The list reached its project limit.", "narrow_scope"],
  row_limit: [2, "The list reached its item limit.", "narrow_scope"],
  pagination_incomplete: [2, "The provider did not return a usable continuation for this list.", "retry"],
  search_incomplete: [2, "The provider returned incomplete search results.", "narrow_scope"],
  response_too_large: [2, "The provider returned more data than Canopy can load for this source.", "narrow_scope"],
  invalid_response: [2, "The provider returned a response Canopy could not read.", "retry"],
  metadata_unavailable: [3, "Some information from this source is unavailable.", ""],
  filter_unsupported: [3, "This source cannot apply some of the selected filters.", "remove_filter"],
  viewer_unknown: [3, "Canopy could not identify your account for this filter.", "reconnect_connector"],
  issues_disabled: [4, "Issues are disabled for this repository.", ""],
  multiple_failures: [5, "This source reported additional problems.", ""],
} satisfies Record<string, [priority: number, detail: string, action: DiagnosticAction]>;

export type DiagnosticReason = keyof typeof reasons;

const filterNames = new Set([
  "state",
  "assignee",
  "author",
  "provider",
  "repository",
  "project",
  "project_id",
  "projectId",
  "source",
  "source_id",
  "sourceId",
  "involvement",
  "review_status",
  "reviewStatus",
  "checks_status",
  "checksStatus",
  "linked_only",
  "linkedOnly",
  "query",
]);

type DiagnosticTime = Timestamp | number;

export interface DiagnosticOptions {
  readonly action?: DiagnosticAction;
  readonly actionUrl?: string;
  /** Repository name or display label from the current authorized source inventory. */
  readonly subject?: string;
  readonly unit?: DiagnosticUnit;
  readonly affectedCount?: number | undefined;
  readonly omittedCount?: number | undefined;
  readonly retryAt?: DiagnosticTime | undefined;
  readonly filters?: readonly string[];
}

export interface SourceDiagnostic {
  readonly reason: DiagnosticReason;
  readonly detail: string;
  readonly action: DiagnosticAction;
  readonly actionUrl: string;
  readonly subject: string;
  readonly unit: DiagnosticUnit;
  readonly affectedCount?: number | undefined;
  readonly omittedCount?: number | undefined;
  readonly retryAt?: Timestamp | undefined;
  readonly filters: readonly string[];
}

const ownerName = "[a-z0-9][a-z0-9-]{0,38}";
const repoPath = new RegExp(`^/${ownerName}/(?!\\.{1,2}$)[a-z0-9_.-]{1,100}$`, "i");
const managePath = new RegExp(`^/(?:organizations/${ownerName}/)?settings/installations/[1-9][0-9]{0,19}$`, "i");
const installPath = /^\/apps\/[a-z0-9][a-z0-9-]{0,99}\/installations\/new$/u;

export function canonicalGitHubActionUrl(value: string, action?: DiagnosticAction): string {
  const origin = "https://github.com";

  if (value.length > 256 || !value.startsWith(`${origin}/`)) return "";
  const url = URL.parse(value);

  if (!url || url.origin !== origin || value !== `${origin}${url.pathname}`) return "";
  const path = url.pathname;
  const install = installPath.test(path) && (!action || action === "install_app");
  const manage = managePath.test(path) && (!action || action === "manage_installation");
  const repository = repoPath.test(path) && (!action || action === "open_repository");

  return install || manage || repository ? value : "";
}

function safeSubject(value: string): string {
  const subject = value.trim();

  if (/\b(?:authorization|bearer|cookie|github_pat_|gh[pousr]_)/iu.test(subject)) return "";

  return /^(?:[\p{L}\p{N}\p{M}][\p{L}\p{N}\p{M} ._@/-]{0,119})$/u.test(subject) ? subject : "";
}

function count(value: number | undefined) {
  return value !== undefined && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff ? value : undefined;
}

function timestamp(value: DiagnosticTime | undefined): Timestamp | undefined {
  if (value === undefined) return undefined;

  if (isMessage(value, TimestampSchema)) {
    const { seconds, nanos } = value;

    return seconds >= -62_135_596_800n &&
      seconds < 253_402_300_800n &&
      Number.isInteger(nanos) &&
      nanos >= 0 &&
      nanos < 1_000_000_000
      ? create(TimestampSchema, { seconds, nanos })
      : undefined;
  }

  return Number.isSafeInteger(value) && value >= -62_135_596_800_000 && value < 253_402_300_800_000
    ? timestampFromMs(value)
    : undefined;
}

/** Details come from controlled templates. Provider error text and headers are never accepted. */
export function diagnostic(reason: DiagnosticReason, options: DiagnosticOptions = {}): SourceDiagnostic {
  const [, detail, defaultAction] = reasons[reason];
  const action = options.action ?? defaultAction;

  return {
    reason,
    detail: detail.slice(0, 256),
    action,
    actionUrl: action ? canonicalGitHubActionUrl(options.actionUrl ?? "", action) : "",
    subject: safeSubject(options.subject ?? ""),
    unit: options.unit ?? "",
    affectedCount: count(options.affectedCount),
    omittedCount: count(options.omittedCount),
    retryAt: timestamp(options.retryAt),
    filters: [...new Set(options.filters?.filter((filter) => filterNames.has(filter)))].sort(),
  };
}

function compareText(a: string, b: string) {
  return a < b ? -1 : Number(a > b);
}

function latest(a: Timestamp | undefined, b: Timestamp | undefined) {
  if (!a || !b) return a ?? b;

  return a.seconds > b.seconds || (a.seconds === b.seconds && a.nanos >= b.nanos) ? a : b;
}

function merge(left: SourceDiagnostic, right: SourceDiagnostic) {
  return diagnostic(left.reason, {
    action: left.action === right.action ? left.action : "",
    actionUrl: left.actionUrl === right.actionUrl ? left.actionUrl : "",
    subject: left.subject,
    unit: left.unit,
    affectedCount: left.affectedCount === right.affectedCount ? left.affectedCount : undefined,
    omittedCount: left.omittedCount === right.omittedCount ? left.omittedCount : undefined,
    retryAt: latest(left.retryAt, right.retryAt),
    filters: [...left.filters, ...right.filters],
  });
}

export function dedupeAndBoundDiagnostics(values: readonly SourceDiagnostic[]): SourceDiagnostic[] {
  const unique = new Map<string, SourceDiagnostic>();
  const hasOverflow = values.some((value) => value.reason === "multiple_failures");

  for (const value of values) {
    if (value.reason === "multiple_failures") continue;
    const entry = diagnostic(value.reason, value);
    const key = JSON.stringify([entry.reason, entry.unit, entry.subject]);
    const previous = unique.get(key);

    unique.set(key, previous ? merge(previous, entry) : entry);
  }

  const ordered = [...unique.values()].sort(
    (a, b) =>
      reasons[a.reason][0] - reasons[b.reason][0] ||
      compareText(a.reason, b.reason) ||
      compareText(a.unit, b.unit) ||
      compareText(a.subject, b.subject),
  );

  const bounded = ordered.slice(0, 8);

  if (hasOverflow || ordered.length > bounded.length) bounded.push(diagnostic("multiple_failures"));

  return bounded;
}

export function toProtoDiagnostic(value: SourceDiagnostic): moduleLists.ModuleSourceDiagnostic {
  const safe = diagnostic(value.reason, value);

  return create(moduleLists.ModuleSourceDiagnosticSchema, { ...safe, filters: [...safe.filters] });
}

export interface SourceStateOptions {
  readonly sourceId: string;
  readonly label: string;
  readonly state: string;
  readonly diagnostics?: readonly SourceDiagnostic[];
  readonly stale?: boolean;
  readonly refreshing?: boolean;
  readonly cachedAt?: DiagnosticTime;
  readonly verifiedAt?: DiagnosticTime;
  readonly retryAt?: DiagnosticTime;
}

export function toProtoSourceState(input: SourceStateOptions): moduleLists.ModuleSourceState {
  const { sourceId, label, state, stale = false, refreshing = false } = input;
  const diagnostics = dedupeAndBoundDiagnostics(input.diagnostics ?? []);
  const primary = diagnostics[0];

  return create(moduleLists.ModuleSourceStateSchema, {
    sourceId,
    label,
    state,
    stale,
    refreshing,
    detail: primary?.reason === "issues_disabled" && state === "ready" ? "" : (primary?.detail ?? ""),
    cachedAt: timestamp(input.cachedAt),
    verifiedAt: timestamp(input.verifiedAt),
    retryAt: timestamp(input.retryAt) ?? diagnostics.find((entry) => entry.retryAt)?.retryAt,
    diagnostics: diagnostics.map(toProtoDiagnostic),
  });
}
