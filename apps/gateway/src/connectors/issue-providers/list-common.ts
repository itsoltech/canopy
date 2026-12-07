import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { connectors, moduleLists } from "@canopy/contracts";
import { str, objectOf, type JsonValue } from "@canopy/domain/json";
import { Code, ConnectError } from "@connectrpc/connect";
import { Option, Predicate, Schema } from "effect";
import { McpFailure } from "../../bots/mcp-errors.ts";
import { GitHubHttpFailure } from "../../github/http-failure.ts";
import { IssueFilterUnsupported, IssueToolUnavailable } from "../issue-read-transport.ts";
import { payload, type IssueToolCall, type ProviderIssue } from "./common.ts";

export type IssueState = "all" | "open" | "closed" | "unknown";

export interface IssueFilters {
  state: IssueState;
  assignee: string;
  query: string;
}

export interface ListedIssue extends ProviderIssue {
  canonicalKey: string;
  state: Exclude<IssueState, "all">;
  updated: string;
  assigneeKey: string;
  assigneeLabel: string;
  repository?: string;
  repositoryId?: string;
  trackerProject?: string;
}

type State = Pick<moduleLists.ModuleSourceState, "state" | "detail" | "retryAt">;

export interface IssuePage extends Pick<State, "state">, Partial<Omit<State, "state">> {
  items: ListedIssue[];
  tenant?: Pick<connectors.IssueListSource, "tenantKey" | "tenantLabel">;
}

export const issuePage = (items: ListedIssue[], complete = true): IssuePage => ({
  items,
  state: complete ? "ready" : "partial",
});

export const PAGE_SIZE = 60;
export const MAX_PAGES = 4;
export const MAX_REPOSITORIES = 32;

export function retryTime(value: string, now: number) {
  const offset = /^\d{1,6}$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;

  return now + (Number.isFinite(offset) && offset > 0 ? Math.min(offset, 86_400_000) : 60_000);
}

export function failurePage(error: Error | undefined, now: number): IssuePage {
  const retry =
    error instanceof GitHubHttpFailure
      ? error.retryAt
      : error instanceof McpFailure && error.status === 429
        ? retryTime(error.retryAfter, now)
        : error instanceof ConnectError && error.code === Code.ResourceExhausted
          ? retryTime("", now)
          : 0;

  if (retry) return { items: [], state: "rate_limited", retryAt: timestampFromDate(new Date(retry)) };

  if (error instanceof IssueFilterUnsupported) return { items: [], state: "unsupported_filter" };

  if (error instanceof IssueToolUnavailable) return { items: [], state: "unsupported" };

  if (
    (error instanceof McpFailure && [401, 403].includes(error.status)) ||
    (error instanceof ConnectError && [Code.Unauthenticated, Code.FailedPrecondition].includes(error.code))
  )
    return { items: [], state: "reconnect_required" };

  return { items: [], state: "unavailable" };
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
  if (!result.isError) return payload(result);

  const value = Option.getOrUndefined(decodeError(result));
  const error = objectOf(value?.structuredContent);
  const fields = objectOf(error["error"]);
  const text = value?.content?.map((row) => row.text ?? "").join(" ") ?? "";
  const status = error["status"] ?? error["statusCode"] ?? fields["status"] ?? fields["code"];
  const retry = error["retryAfter"] ?? objectOf(error["headers"])["retry-after"];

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

/** A page counts as exhausted only with a provider pagination signal. */
export async function collectIssues(
  read: (cursor: string, page: number) => Promise<{ items: ListedIssue[]; next: string; complete: boolean }>,
  now: () => number,
): Promise<IssuePage> {
  const items: ListedIssue[] = [];
  const seen = new Set<string>();
  let cursor = "";

  for (let page = 1; page <= MAX_PAGES; page++) {
    try {
      const result = await read(cursor, page);
      items.push(...result.items);

      if (result.complete) return issuePage(items);

      if (!result.next || result.next.length > 1024 || seen.has(result.next)) break;
      cursor = result.next;
      seen.add(cursor);
    } catch (cause) {
      const failure = failurePage(cause instanceof Error ? cause : undefined, now());

      const denied =
        failure.state === "reconnect_required" ||
        (cause instanceof GitHubHttpFailure && [403, 404].includes(cause.status) && !cause.retryAt);

      return items.length && !denied && failure.state !== "unsupported_filter"
        ? { ...failure, items, state: failure.state === "rate_limited" ? "rate_limited" : "partial" }
        : failure;
    }
  }

  return issuePage(items, false);
}

export function stringOrNumber(value: JsonValue | undefined) {
  return Predicate.isNumber(value) && Number.isSafeInteger(value) ? String(value) : str(value);
}
