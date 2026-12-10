import { HttpError } from "#lib/shared/http.ts";
import {
  isInvalidDiffSnapshot,
  readThreadDiff,
  ThreadDiffError,
  type InvalidDiffSnapshot,
  type ThreadDiffFile,
  type ThreadDiffLine,
} from "./diff-api.ts";
import { highlightDiffPage, type DiffPageTokens } from "./diff-highlight.ts";

export const DIFF_PAGE_LINES = 128;
const MAX_PAGES = 128;
const MAX_BYTES = 16 * 1024 * 1024;

export interface DiffPageTarget {
  path: string;
  offset: number;
  count: number;
}

const pageKey = (target: DiffPageTarget) => `${target.path}\0${target.offset}`;

/** Viewport pages precede nearby prefetch; leaving that window cancels obsolete work. */
export class DiffPages {
  revision = $state(0);
  error = $state("");
  #invalidSnapshot = $state<InvalidDiffSnapshot>();
  #highlightRevision = $state(0);
  #cache = new Map<string, { lines: ThreadDiffLine[]; bytes: number }>();
  #highlights = new WeakMap<ThreadDiffLine[], DiffPageTokens>();
  #highlightWanted = new Map<ThreadDiffLine[], string>();
  #highlighting = false;
  #running = new Map<string, AbortController>();
  #wanted = new Map<string, DiffPageTarget>();
  #failed = new Set<string>();
  #snapshot = "";
  #generation = 0;
  #bytes = 0;

  constructor(
    readonly threadId: string,
    readonly accessEnded: () => void,
  ) {}

  get invalidSnapshot() {
    return this.#invalidSnapshot;
  }

  row(path: string, offset: number) {
    void this.revision;
    void this.#highlightRevision;
    const start = Math.floor(offset / DIFF_PAGE_LINES) * DIFF_PAGE_LINES;
    const lines = this.#cache.get(`${path}\0${start}`)?.lines;
    const index = offset - start;

    return { line: lines?.[index], tokens: lines ? this.#highlights.get(lines)?.[index] : undefined };
  }

  highlight(targets: readonly DiffPageTarget[], canPublish: () => boolean): void {
    const wanted = new Map<ThreadDiffLine[], string>();

    for (const target of targets) {
      const page = this.#cache.get(pageKey(target));

      if (page) wanted.set(page.lines, target.path);
    }

    this.#highlightWanted = wanted;

    if (!this.#highlighting) void this.#highlightVisible(canPublish);
  }

  async #highlightVisible(canPublish: () => boolean): Promise<void> {
    this.#highlighting = true;

    try {
      for (;;) {
        const candidate = [...this.#highlightWanted].find(([lines]) => !this.#highlights.has(lines));

        if (!candidate) return;
        const [lines, path] = candidate;
        const wanted = () => this.#highlightWanted.has(lines);
        const tokens = await highlightDiffPage(path, lines, wanted);

        if (!canPublish()) return;

        if (!tokens || !wanted()) continue;
        this.#highlights.set(lines, tokens);

        if (tokens.length) this.#highlightRevision++;
      }
    } finally {
      this.#highlighting = false;
    }
  }

  window(snapshot: string, targets: DiffPageTarget[]): void {
    if (snapshot !== this.#snapshot) {
      this.clear();
      this.#snapshot = snapshot;
      this.#invalidSnapshot = undefined;
    }

    if (this.#invalidSnapshot) return;

    this.#wanted = new Map(targets.map((target) => [pageKey(target), target]));
    this.#failed = new Set([...this.#failed].filter((key) => this.#wanted.has(key)));

    for (const [key, controller] of this.#running) {
      if (!this.#wanted.has(key)) controller.abort();
    }

    for (const key of this.#wanted.keys()) {
      const page = this.#cache.get(key);

      if (page) {
        this.#cache.delete(key);
        this.#cache.set(key, page);
      }
    }

    this.pump();
  }

  private pump(): void {
    if (this.#invalidSnapshot) return;

    for (const [key, target] of this.#wanted) {
      if (this.#running.size >= 3) break;

      if (this.#cache.has(key) || this.#running.has(key) || this.#failed.has(key)) continue;
      const controller = new AbortController();
      this.#running.set(key, controller);
      void this.read(key, target, controller);
    }
  }

  private async read(key: string, target: DiffPageTarget, controller: AbortController): Promise<void> {
    const generation = this.#generation;
    const snapshot = this.#snapshot;
    const lines: ThreadDiffLine[] = [];

    try {
      while (lines.length < target.count) {
        const page = await readThreadDiff(
          this.threadId,
          snapshot,
          target.path,
          target.offset + lines.length,
          target.count - lines.length,
          controller.signal,
        );

        if (controller.signal.aborted || generation !== this.#generation) return;

        if (isInvalidDiffSnapshot(page.error)) {
          this.invalidate(snapshot, page.error);

          return;
        }

        if (page.error !== ThreadDiffError.UNSPECIFIED) {
          throw new Error("Could not read diff lines");
        }

        if (!page.lines.length) throw new Error("No diff lines returned.");
        lines.push(...page.lines);
      }

      const bytes = lines.reduce((sum, line) => sum + line.text.length * 2 + 80, 0);
      this.#cache.set(key, { lines, bytes });
      this.#bytes += bytes;
      this.trim();
      this.revision++;
    } catch (cause) {
      if (controller.signal.aborted || generation !== this.#generation) return;

      if (cause instanceof HttpError && [401, 403, 404].includes(cause.status)) {
        this.accessEnded();

        return;
      }

      this.#failed.add(key);
      this.error = "Changes could not be loaded. Check the connection, then retry.";
    } finally {
      if (this.#running.get(key) === controller) this.#running.delete(key);

      if (generation === this.#generation) this.pump();
    }
  }

  private trim(): void {
    for (const [key, page] of this.#cache) {
      if (this.#cache.size <= MAX_PAGES && this.#bytes <= MAX_BYTES) break;
      this.#cache.delete(key);
      this.#bytes -= page.bytes;

      if (this.#wanted.has(key)) {
        this.#failed.add(key);
        this.error = "Some lines exceed the review limit. Reduce the visible changes, then retry.";
      }
    }
  }

  retry(): void {
    this.#failed.clear();
    this.error = "";
    this.pump();
  }

  invalidate(snapshot: string, reason: InvalidDiffSnapshot): void {
    if (snapshot !== this.#snapshot || this.#invalidSnapshot) return;

    this.#invalidSnapshot = reason;
    this.pause();
  }

  reset(): void {
    this.pause();
    this.#snapshot = "";
    this.#invalidSnapshot = undefined;
  }

  pause(): void {
    this.#wanted.clear();
    this.clear();
  }

  clear(): void {
    this.#generation++;
    this.#highlightWanted.clear();

    for (const controller of this.#running.values()) controller.abort();
    this.#running.clear();
    this.#cache.clear();
    this.#failed.clear();
    this.#bytes = 0;
    this.error = "";
    this.revision++;
  }
}

export function diffPageTargets(rows: readonly { file: ThreadDiffFile; offset: number }[]): DiffPageTarget[] {
  const targets = new Map<string, DiffPageTarget>();

  for (const row of rows) {
    if (row.offset < 0 || !row.file.lineCount) continue;
    const offset = Math.floor(row.offset / DIFF_PAGE_LINES) * DIFF_PAGE_LINES;
    const target = { path: row.file.path, offset, count: Math.min(DIFF_PAGE_LINES, row.file.lineCount - offset) };
    targets.set(pageKey(target), target);
  }

  return [...targets.values()].slice(0, MAX_PAGES);
}
