import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { connectors, moduleLists } from "@canopy/contracts";
import { str, objectOf, type JsonValue } from "@canopy/domain/json";
import { Code, ConnectError } from "@connectrpc/connect";
import { Option, Predicate, Schema } from "effect";
import { McpFailure } from "../../bots/mcp-errors.ts";
import { GitHubHttpFailure, githubDiagnosticReason, repositoryDenied } from "../../github/http-failure.ts";
import { diagnostic, type DiagnosticReason, type SourceDiagnostic } from "../../module-lists/diagnostics.ts";
import { IssueFilterUnsupported, IssueToolUnavailable } from "../issue-read-transport.ts";
import { ModuleReadTooLarge } from "../module-read-session.ts";
import { payload, type IssueToolCall, type ProviderIssue } from "./common.ts";

export type IssueState = "all" | "open" | "closed" | "unknown";

export type ModuleDiagnostic = SourceDiagnostic;

export interface IssueFilters {
  state: IssueState;
  assignee: string;
  query: string;
  /** `""`, `all`, `me` or `user:<key>`: who created the issue. */
  author?: string;
  /** Canonical GitHub `owner/name`, already checked against the authorized inventory. */
  repository?: string;
}

export interface ListedIssue extends ProviderIssue {
  canonicalKey: string;
  state: Exclude<IssueState, "all">;
  priority?: string;
  created: string;
  updated: string;
  assigneeKey: string;
  assigneeLabel: string;
  repository?: string;
  repositoryId?: string;
  trackerProject?: string;
  authorKey?: string;
  authorLabel?: string;
  /** Canonical `owner/name` of a GitHub issue. */
  repositoryName?: string;
  /** Immutable repository ID where verified. */
  repositoryKey?: string;
  /** Absent when unknown; never false without proof. */
  viewerIsAuthor?: boolean;
}

type State = Pick<moduleLists.ModuleSourceState, "state" | "detail" | "retryAt">;

export interface IssuePage extends Pick<State, "state">, Partial<Omit<State, "state">> {
  items: ListedIssue[];
  tenant?: Pick<connectors.IssueListSource, "tenantKey" | "tenantLabel">;
  diagnostics?: ModuleDiagnostic[];
  viewerKey?: string;
  viewerLabel?: string;
  /** Advisory filter modes, e.g. `author:me` or `assignee:user`. */
  supportedFilters?: string[];
}

/** The page signals the provider gave for one read; `next` must be a fresh continuation. */
export interface IssueRead {
  items: ListedIssue[];
  next: string;
  complete: boolean;
  diagnostics?: ModuleDiagnostic[];
}

export const issuePage = (items: ListedIssue[], complete = true): IssuePage => ({
  items,
  state: complete ? "ready" : "partial",
});

export const PAGE_SIZE = 60;
export const MAX_PAGES = 4;
export const MAX_REPOSITORIES = 32;

/** Concurrent tool calls per connector session. */
export const READ_CONCURRENCY = 2;

/** The provider answered a read with a structured authentication (401) or permission (403) failure. */
export class IssueAccessDenied extends Error {
  constructor(readonly reason: "reconnect_required" | "permission_denied") {
    super("Issue provider denied the read");
  }
}

/** The provider returned a payload that the list cannot read. */
export class IssueInvalidResponse extends Error {
  constructor() {
    super("Invalid issue provider response");
  }
}

export type AuthorFilter = { kind: "all" } | { kind: "me" } | { kind: "user"; key: string };

export function authorFilter(value = ""): AuthorFilter {
  if (!value || value === "all") return { kind: "all" };

  if (value === "me") return { kind: "me" };

  if (value.startsWith("user:") && value.length > 5) return { kind: "user", key: value.slice(5) };
  throw new IssueFilterUnsupported(["author"]);
}

export function issueAuthor(key: string, label = key) {
  return key ? { authorKey: key.slice(0, 256), authorLabel: (label || key).slice(0, 256) } : {};
}

export function retryTime(value: string, now: number) {
  const offset = /^\d{1,6}$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;

  return now + (Number.isFinite(offset) && offset > 0 ? Math.min(offset, 86_400_000) : 60_000);
}

interface Failure {
  state: string;
  reason: DiagnosticReason;
  retry?: number;
  filters?: readonly string[];
}

function mcpFailure(error: McpFailure, now: number): Failure {
  if (error.status === 429)
    return { state: "rate_limited", reason: "rate_limited", retry: retryTime(error.retryAfter, now) };

  if ([401, 403].includes(error.status) || error.kind === "oauth")
    return { state: "reconnect_required", reason: "reconnect_required" };

  if (error.kind === "timeout") return { state: "unavailable", reason: "deadline_exceeded" };

  if (error.kind === "protocol" && ["-32601", "-32602"].includes(error.serverCode))
    return { state: "unavailable", reason: "tool_unavailable" };

  if (error.kind === "protocol" && error.serverCode === "invalid_response")
    return { state: "unavailable", reason: "invalid_response" };

  return { state: "unavailable", reason: "upstream_unavailable" };
}

function connectFailure(error: ConnectError, now: number): Failure {
  if (error.code === Code.ResourceExhausted)
    return { state: "rate_limited", reason: "rate_limited", retry: retryTime("", now) };

  if ([Code.Unauthenticated, Code.FailedPrecondition].includes(error.code))
    return { state: "reconnect_required", reason: "reconnect_required" };

  if (error.code === Code.Unimplemented) return { state: "unavailable", reason: "tool_unavailable" };

  return { state: "unavailable", reason: githubDiagnosticReason(error) };
}

function classify(error: Error | undefined, now: number): Failure {
  if (error instanceof GitHubHttpFailure)
    return error.retryAt
      ? { state: "rate_limited", reason: "rate_limited", retry: error.retryAt }
      : { state: "unavailable", reason: githubDiagnosticReason(error) };

  if (error instanceof McpFailure) return mcpFailure(error, now);

  if (error instanceof IssueAccessDenied)
    return { state: error.reason === "reconnect_required" ? error.reason : "unavailable", reason: error.reason };

  if (error instanceof ConnectError) return connectFailure(error, now);

  if (error instanceof IssueFilterUnsupported)
    return { state: "unsupported_filter", reason: "filter_unsupported", filters: error.filters };

  if (error instanceof ModuleReadTooLarge) return { state: "unavailable", reason: "response_too_large" };

  if (error instanceof IssueToolUnavailable) return { state: "unsupported", reason: "tool_unavailable" };

  if (error instanceof IssueInvalidResponse) return { state: "unavailable", reason: "invalid_response" };

  if (error?.name === "TimeoutError" || error?.name === "AbortError")
    return { state: "unavailable", reason: "deadline_exceeded" };

  return { state: "unavailable", reason: "upstream_unavailable" };
}

/** A failed read with a structured, sanitized cause. Provider error text never reaches the page. */
export function failurePage(error: Error | undefined, now: number, subject = ""): IssuePage {
  const { state, reason, retry, filters } = classify(error, now);
  const retryAt = retry ? timestampFromDate(new Date(retry)) : undefined;

  return {
    items: [],
    state,
    ...(retryAt && { retryAt }),
    diagnostics: [diagnostic(reason, { subject, retryAt, ...(filters && { filters }) })],
  };
}

/** Joins pages of one source. Rate limits win; failures without rows stay failures; causes are kept. */
export function combineIssuePages(pages: readonly IssuePage[]): IssuePage {
  const items = pages.flatMap((page) => page.items);
  const diagnostics = pages.flatMap((page) => page.diagnostics ?? []);
  const retry = pages.find((page) => page.state === "rate_limited");
  const failed = pages.find((page) => page.state !== "ready");
  const base = retry ?? (failed && !items.length ? failed : issuePage(items, !failed));

  return { ...base, items, ...(diagnostics.length && { diagnostics }) };
}

/** Runs reads with at most `limit` in flight and keeps input order. `read` must not throw. */
export async function mapBounded<T, R>(
  values: readonly T[],
  limit: number,
  read: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const queue = values.entries();

  const worker = async () => {
    for (const [index, value] of queue) results[index] = await read(value, index);
  };

  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), values.length) }, worker));

  return results;
}

const decodeError = Schema.decodeUnknownOption(
  Schema.Struct({
    structuredContent: Schema.optional(Schema.JsonObject),
    content: Schema.optional(
      Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
    ),
  }),
);

export function issuePayload(result: Awaited<ReturnType<IssueToolCall>>) {
  if (!result.isError)
    try {
      return payload(result);
    } catch {
      throw new IssueInvalidResponse();
    }

  const value = Option.getOrUndefined(decodeError(result));
  const error = objectOf(value?.structuredContent);
  const fields = objectOf(error["error"]);
  const text = value?.content?.map((row) => row.text ?? "").join(" ") ?? "";
  const status = error["status"] ?? error["statusCode"] ?? fields["status"] ?? fields["code"];
  const retry = error["retryAfter"] ?? objectOf(error["headers"])["retry-after"];

  // Lost access decides before any transient cause, so a denial never serves earlier rows.
  if (status === 401 || status === "401") throw new IssueAccessDenied("reconnect_required");

  if (status === 403 || status === "403") throw new IssueAccessDenied("permission_denied");

  if (status === 429 || status === "429" || /\b429\b|\brate limit(?:ed)?\b/i.test(text))
    throw new McpFailure("http", "tools/call", 429, "", "", String(retry ?? ""));

  if (status === 400 || status === "400" || /\b400\b|invalid JQL/i.test(text))
    throw new McpFailure("http", "tools/call", 400);

  if (status === 404 || status === "404" || /\b404\b|issue (?:key )?(?:not found|does not exist)/i.test(text))
    throw new McpFailure("http", "tools/call", 404);

  throw new Error("Issue provider read failed");
}

export function issueDate(value: string) {
  const date = new Date(value);

  return Number.isFinite(date.getTime()) ? timestampFromDate(date) : undefined;
}

export function issueAssignee(key: string, label = key) {
  return { assigneeKey: key.slice(0, 256), assigneeLabel: label.slice(0, 256) };
}

/**
 * A page counts as exhausted only with a provider pagination signal. A missing or repeated continuation
 * and the page cap are reported separately; a later failure keeps earlier rows unless access was lost.
 */
export async function collectIssues(
  read: (cursor: string, page: number) => Promise<IssueRead>,
  now: () => number,
  subject = "",
): Promise<IssuePage> {
  const items: ListedIssue[] = [];
  const notes: ModuleDiagnostic[] = [];
  const seen = new Set<string>();
  let cursor = "";

  for (let page = 1; page <= MAX_PAGES; page++) {
    try {
      const result = await read(cursor, page);
      items.push(...result.items);
      notes.push(...(result.diagnostics ?? []));

      if (result.complete) return { ...issuePage(items), ...(notes.length && { diagnostics: notes }) };

      if (!result.next || result.next.length > 1024 || seen.has(result.next)) {
        notes.push(diagnostic("pagination_incomplete", { subject, unit: "pages", affectedCount: page }));

        return { ...issuePage(items, false), diagnostics: notes };
      }

      cursor = result.next;
      seen.add(cursor);
    } catch (cause) {
      const failure = failurePage(cause instanceof Error ? cause : undefined, now(), subject);
      const reason = failure.diagnostics?.[0]?.reason;

      const denied =
        failure.state === "reconnect_required" ||
        (reason !== undefined && repositoryDenied(reason)) ||
        (cause instanceof GitHubHttpFailure && [403, 404].includes(cause.status) && !cause.retryAt);

      return items.length && !denied && failure.state !== "unsupported_filter"
        ? {
            ...failure,
            items,
            state: failure.state === "rate_limited" ? "rate_limited" : "partial",
            diagnostics: [...notes, ...(failure.diagnostics ?? [])],
          }
        : failure;
    }
  }

  notes.push(diagnostic("page_limit", { subject, unit: "pages", affectedCount: MAX_PAGES }));

  return { ...issuePage(items, false), diagnostics: notes };
}

export function stringOrNumber(value: JsonValue | undefined) {
  return Predicate.isNumber(value) && Number.isSafeInteger(value) ? String(value) : str(value);
}
