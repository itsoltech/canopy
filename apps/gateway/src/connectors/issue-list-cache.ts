import { repositoryDenied } from "../github/http-failure.ts";
import type { DiagnosticReason } from "../module-lists/diagnostics.ts";
import type { IssuePage } from "./issue-providers/list-common.ts";

/** What a cached source collection covers: a kept partial read carries when it is read again. */
export interface IssueCoverage {
  /** A partial read kept past a transient failure is read again from this time (ms). */
  readonly retryAt?: number;
}

/** A kept partial read is read again this long after it (ms): polls show it meanwhile instead of starting cold. */
const PARTIAL_RETRY_MS = 10_000;

export const transient = new Set<DiagnosticReason>([
  "deadline_exceeded",
  "rate_limited",
  "upstream_unavailable",
  "capacity_busy",
]);

export const reasons = (pages: readonly IssuePage[]) =>
  pages.flatMap((page) => page.diagnostics ?? []).map((d) => d.reason);

export const hasData = (page: IssuePage) => page.state === "ready" || page.state === "partial";

/** Only complete or capped data is reused; failures and transient gaps are read again. */
export const cacheable = (pages: readonly IssuePage[]) =>
  pages.every(hasData) && !reasons(pages).some((reason) => transient.has(reason));

/** A transient failure may fall back to earlier authorized data; lost access never does. */
export const denied = (pages: readonly IssuePage[]) =>
  reasons(pages).some((reason) => repositoryDenied(reason) || reason === "reconnect_required");

export const transientFailure = (pages: readonly IssuePage[]) =>
  !cacheable(pages) &&
  reasons(pages).some((reason) => transient.has(reason)) &&
  !denied(pages) &&
  pages.every((page) => hasData(page) || page.state === "rate_limited" || page.state === "unavailable");

/**
 * Authorized rows a read kept past its deadline, such as page 1 before a later page timed out. Other transient
 * causes are read again at once, as before.
 */
export const retainable = (pages: readonly IssuePage[]) =>
  transientFailure(pages) &&
  pages.some((page) => page.items.length > 0) &&
  reasons(pages).every((reason) => !transient.has(reason) || reason === "deadline_exceeded");

/** When a kept partial read is read again. */
export const partialRetryAt = (at: number) => at + PARTIAL_RETRY_MS;
