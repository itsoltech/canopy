import { timestampMs } from "@bufbuild/protobuf/wkt";
import { repositoryDenied } from "../github/http-failure.ts";
import type { DiagnosticReason } from "../module-lists/diagnostics.ts";
import type { SavedIssueSource } from "./issue-list-sources.ts";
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

/** Retain readable pages when another page or site failed temporarily. */
export const retainable = (pages: readonly IssuePage[]) =>
  transientFailure(pages) && pages.some((page) => page.items.length > 0);

export function partialRetryAt(now: number, pages: readonly IssuePage[]) {
  let until = now + PARTIAL_RETRY_MS;

  for (const page of pages) {
    for (const note of page.diagnostics ?? []) {
      if (note.retryAt) until = Math.max(until, timestampMs(note.retryAt));
    }
  }

  return until;
}

/** Polls for other sources must not keep starting a read that just failed. No issue content is kept here. */
export class IssueBackoff {
  readonly #failures = new Map<string, { until: number; pages: IssuePage[] }>();

  record(id: string, pages: IssuePage[], now: number) {
    this.#failures.delete(id);

    if (cacheable(pages) && !denied(pages)) return;
    const until = partialRetryAt(now, pages);

    this.#failures.set(id, { until, pages: pages.map((page) => ({ ...page, items: [] })) });

    if (this.#failures.size > 256) {
      const oldest = this.#failures.keys().next().value;

      if (oldest !== undefined) this.#failures.delete(oldest);
    }
  }

  get(id: string, now: number) {
    const failure = this.#failures.get(id);

    if (!failure) return;

    if (now < failure.until) return failure.pages;
    this.#failures.delete(id);

    return undefined;
  }
}

/** A failed repository cannot contribute rows to a saved view, even on a multi-alias HTTP denial. */
export function afterIssueFailure(pages: IssuePage[], saved: SavedIssueSource) {
  const notes = pages.flatMap((page) => page.diagnostics ?? []);
  const lost = notes.filter((note) => repositoryDenied(note.reason));

  if (!saved || notes.some((note) => note.reason === "reconnect_required") || lost.some((note) => !note.subject))
    return { pages, meta: { stale: false, refreshing: false } };

  const excluded = new Set(lost.map((note) => note.subject.toLowerCase()));

  return {
    pages: saved.pages.map((page) => ({
      ...page,
      items: page.items.filter((row) => !excluded.has(row.repositoryName?.toLowerCase() ?? "")),
      state: "partial",
      diagnostics: [...(page.diagnostics ?? []), ...notes],
    })),
    meta: { ...saved.meta, stale: true, refreshing: false },
  };
}
