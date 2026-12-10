/** A first page as it was read, with the time of the read. */
export interface CachedPage<Page> {
  page: Page;
  loadedAt: number;
}

/**
 * Who a page was read from: each source and computer by a stable key, `true` while Canopy may read it. A source
 * that needs an account, an installation or a reconnect is `false`.
 */
export type PageAccess = ReadonlyMap<string, boolean>;

const denied = new Set(["account_required", "installation_required", "reconnect_required", "unsupported"]);

/** Causes that mean access was lost, whatever state the source reports with them (often `unavailable`). */
const lostAccess = new Set([
  "permission_denied",
  "repository_not_found_or_inaccessible",
  "repository_identity_changed",
  "sso_required",
  "account_disconnected",
  "reconnect_required",
  "installation_suspended",
  "repository_not_installed",
  "repository_not_selected",
  "account_selection_required",
]);

/** How a source answered, as far as access goes. */
export interface ReadableStatus {
  state: string;
  diagnostics?: readonly { reason: string }[] | undefined;
}

/**
 * Whether Canopy may read a source that answered so. One it could not reach this time still counts; one with a
 * cause that says access was lost does not, in any state.
 */
export function sourceReadable(status: ReadableStatus | undefined): boolean {
  if (!status) return true;

  return !denied.has(status.state) && !status.diagnostics?.some((cause) => lostAccess.has(cause.reason));
}

interface Entry<Page> extends CachedPage<Page> {
  access: PageAccess;
}

/** The server filters as a cache key: the same filters in any key order give the same signature. */
export function filterSignature<Filters extends object>(
  filters: Filters,
  omit: readonly (keyof Filters)[] = [],
): string {
  const entries: [string, Filters[keyof Filters]][] = [];

  for (const key in filters) if (!omit.includes(key)) entries.push([key, filters[key]]);

  return JSON.stringify(entries.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The first pages a feed read last, by filter signature: a filter the owner returns to shows at once while a fresh
 * read runs. It lives in memory only and holds at most `limit` pages, dropping the one unused longest.
 *
 * Rows never outlive access to their source. `clear()` empties it when the gateway scope changes. A fresh page that
 * shows a source lost (it needs an account or a reconnect now, or it left the list) drops every other page, since
 * any of them may hold its rows.
 */
export class FeedCache<Page> {
  readonly #limit: number;
  readonly #entries = new Map<string, Entry<Page>>();
  /** What the last read of each source said. */
  readonly #known = new Map<string, boolean>();

  constructor(limit = 8) {
    this.#limit = limit;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** The page for these filters, marked as used. */
  get(signature: string): CachedPage<Page> | undefined {
    const entry = this.#entries.get(signature);

    if (!entry) return undefined;
    this.#entries.delete(signature);
    this.#entries.set(signature, entry);

    return { page: entry.page, loadedAt: entry.loadedAt };
  }

  /** Keeps a fresh first page; returns whether access was lost and the other pages were dropped. */
  set(signature: string, page: Page, access: PageAccess, loadedAt = Date.now()): boolean {
    const lost = this.#lost(signature, access);

    if (lost) this.#entries.clear();

    for (const [key, readable] of access) this.#known.set(key, readable);
    this.#entries.delete(signature);
    this.#entries.set(signature, { page, access, loadedAt });

    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#limit) break;
      this.#entries.delete(oldest);
    }

    return lost;
  }

  delete(signature: string): void {
    this.#entries.delete(signature);
  }

  /** Forgets every page and what was known about access: another gateway, account or pairing. */
  clear(): void {
    this.#entries.clear();
    this.#known.clear();
  }

  #lost(signature: string, access: PageAccess): boolean {
    for (const [key, readable] of access) if (!readable && this.#known.get(key)) return true;

    const previous = this.#entries.get(signature);

    if (!previous) return false;

    // The same filters listed it before: it is gone, not filtered out.
    for (const [key, readable] of previous.access) if (readable && !access.has(key)) return true;

    return false;
  }
}
