import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import {
  findingRevision,
  fixHash,
  fixHunks,
  fixSummary,
  readFix,
  type FixDecision,
  type FixHunk,
} from "@canopy/domain/github-fixes";

interface FixApi {
  commits(request: github.PullRequestPageRequest): Promise<github.PullRequestCommitsPage>;
  files(request: github.PullRequestPageRequest): Promise<github.PullRequestFilesPage>;
  diff(request: github.PullRequestPageRequest): Promise<github.PullRequestDiff>;
  reviews(request: github.PullRequestPageRequest): Promise<github.PullRequestReviewThreadsPage>;
  refresh(id: string): Promise<github.PullRequestSnapshot>;
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export function fixScope(snapshot: github.PullRequestSnapshot, owner: string) {
  return JSON.stringify([owner, snapshot.accountId, String(snapshot.accessRevision), snapshot.summary?.ref?.id]);
}

export function fixComparison(snapshot: github.PullRequestSnapshot, owner: string) {
  return {
    scope: fixScope(snapshot, owner),
    id: snapshot.summary?.ref?.id ?? "",
    repository: snapshot.summary?.ref?.repositoryName ?? "",
    head: snapshot.summary?.headSha ?? "",
    base: snapshot.baseSha,
  };
}

interface CommitList {
  commits: github.PullRequestCommit[];
  partial: boolean;
}

/** One read per PR comparison across all its discussions. No patch reads until someone opens a fix. */
export class FixIndex {
  #pending?: Promise<CommitList> | undefined;
  constructor(
    readonly comparison: ReturnType<typeof fixComparison>,
    readonly owner: string,
    readonly api: FixApi,
  ) {}

  request(fields: MessageInitShape<typeof github.PullRequestPageRequestSchema>) {
    return create(github.PullRequestPageRequestSchema, {
      pullRequestId: this.comparison.id,
      headSha: this.comparison.head,
      baseSha: this.comparison.base,
      ...fields,
    });
  }

  check(page: github.PullRequestPageInfo | undefined) {
    if (!page || page.stale || page.headSha !== this.comparison.head || page.baseSha !== this.comparison.base)
      throw new Error("Refresh the pull request.");

    return page;
  }

  commits() {
    this.#pending ??= this.load().catch((cause) => {
      this.#pending = undefined;
      throw cause;
    });

    return this.#pending;
  }

  private async load(): Promise<CommitList> {
    const commits: github.PullRequestCommit[] = [];
    let cursor = "";
    let partial = false;
    let pages = 0;

    do {
      const result = await this.api.commits(this.request({ cursor }));
      const page = this.check(result.page);
      partial ||= page.completeness !== "complete";
      commits.push(...result.commits);
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 9);

    return { commits: commits.reverse(), partial: partial || !!cursor };
  }

  async verify(thread: github.PullRequestReviewThread) {
    const result = await this.api.reviews(this.request({ resourceId: thread.id, refresh: true }));
    const root = result.threads[0];
    const page = this.check(result.page);

    if (
      page.completeness !== "complete" ||
      !root ||
      root.id !== thread.id ||
      findingRevision(root) !== findingRevision(thread)
    )
      throw new Error("Review changed.");

    const fresh = await this.api.refresh(this.comparison.id);

    if (
      fresh.stale ||
      fixScope(fresh, this.owner) !== this.comparison.scope ||
      fresh.summary?.headSha !== this.comparison.head ||
      fresh.baseSha !== this.comparison.base
    )
      throw new Error("Pull request changed.");
  }
}

interface Selection {
  commit: github.PullRequestCommit | undefined;
  files: github.PullRequestFile[];
  cursor: string;
  file: github.PullRequestFile | undefined;
  hunks: FixHunk[];
  hunk: FixHunk | undefined;
  detail: string;
}

const blank = (): Selection => ({
  commit: undefined,
  files: [],
  cursor: "",
  file: undefined,
  hunks: [],
  hunk: undefined,
  detail: "",
});

export interface FixView extends Selection, CommitList {
  summary: ReturnType<typeof fixSummary> | undefined;
  saved: FixDecision | undefined;
  busy: boolean;
  saving: boolean;
  error: string;
}

const loadError = "Could not check the fix. Refresh the pull request, then retry.";

/** A preview is disposable. Only an explicit decision replaces the saved reference. */
export class FixReview {
  #listeners = new Set<() => void>();
  #version = 0;
  #open = false;
  readonly key: string;
  #raw: string | null = null;
  #view: FixView = {
    ...blank(),
    commits: [],
    partial: false,
    summary: undefined,
    saved: undefined,
    busy: true,
    saving: false,
    error: "",
  };

  constructor(
    readonly index: FixIndex,
    readonly thread: github.PullRequestReviewThread,
  ) {
    this.key = "canopy.pr-fix.v1." + fixHash(JSON.stringify([index.comparison.scope, thread.id]));
  }

  snapshot = () => this.#view;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };

  private update(patch: Partial<FixView>) {
    this.#view = { ...this.#view, ...patch };

    for (const listener of this.#listeners) listener();
  }

  private summary(list: CommitList, saved: FixDecision | undefined) {
    return fixSummary(
      list.commits,
      list.partial,
      saved,
      this.thread,
      this.index.comparison.head,
      this.index.comparison.base,
    );
  }

  async start() {
    const version = ++this.#version;
    this.update({ ...blank(), summary: undefined, busy: true, saving: false, error: "" });

    try {
      const [list, raw] = await Promise.all([this.index.commits(), this.index.api.read(this.key)]);

      if (version !== this.#version) return;
      this.#raw = raw;
      const saved = readFix(raw);
      this.update({ ...list, saved, summary: this.summary(list, saved), busy: false });

      if (this.#open) this.open(true);
    } catch {
      if (version === this.#version) this.update({ error: loadError, busy: false });
    }
  }

  stop() {
    this.#version++;
  }

  open(value: boolean) {
    this.#open = value;

    if (!this.#view.summary || this.#view.saving) return;
    this.stop();
    this.update({ ...blank(), busy: false, error: "" });
    const chosen = this.#view.summary?.chosen;

    if (value && chosen) void this.chooseCommit(chosen.sha);
  }

  async chooseCommit(sha: string, more = false) {
    const commit = this.#view.commits.find((c) => c.sha === sha);

    if (!commit || this.#view.saving) return;

    const version = ++this.#version;
    const before = this.#view;
    const cursor = more ? before.cursor : "";
    this.update({ ...(!more && blank()), commit, busy: true, error: "" });

    try {
      const result = await this.index.api.files(this.index.request({ commitSha: sha, cursor }));

      if (version !== this.#version) return;
      const page = this.index.check(result.page);
      const files = more ? [...before.files, ...result.files] : result.files;
      this.update({ files, cursor: page.nextCursor, busy: false, detail: page.detail });

      if (more && before.file) return;
      const saved = before.saved?.state !== "dismissed" && before.saved?.sha === sha ? before.saved : undefined;
      const matches = result.files.filter((f) => f.path === this.thread.path || f.previousPath === this.thread.path);

      const file = saved
        ? result.files.find((f) => fixHash(f.path) === saved.file)
        : matches.length === 1
          ? matches[0]
          : files.length === 1 && !page.nextCursor
            ? files[0]
            : undefined;

      if (file) await this.chooseFile(file.path);
      else if (saved)
        this.update({
          detail: page.nextCursor
            ? "Load more files to find the linked change."
            : "Linked file unavailable. Choose another file.",
        });
    } catch {
      if (version === this.#version) this.update({ busy: false, error: loadError });
    }
  }

  async chooseFile(path: string) {
    const { commit, files, saved } = this.#view;
    const file = files.find((f) => f.path === path);

    if (!commit || !file || this.#view.saving) return;
    const version = ++this.#version;
    this.update({ file, hunks: [], hunk: undefined, busy: true, detail: "", error: "" });

    try {
      const result = await this.index.api.diff(
        this.index.request({
          path,
          commitSha: commit.sha,
          resourceId: String(file.sourcePage),
        }),
      );

      if (version !== this.#version) return;
      const page = this.index.check(result.page);

      if (result.file?.path !== path) throw new Error("File changed.");
      const hunks = fixHunks(result.patch, this.thread);
      const linked = saved && saved.state !== "dismissed" && saved.sha === commit.sha && saved.file === fixHash(path);

      const matches = hunks.filter(
        (h) => h.overlaps && (path === this.thread.path || file.previousPath === this.thread.path),
      );

      const hunk = linked
        ? hunks.find((h) => h.key === saved.hunk)
        : hunks.length === 1
          ? hunks[0]
          : matches.length === 1
            ? matches[0]
            : undefined;

      const detail = !hunks.length
        ? page.detail || "No diff available. Choose another file."
        : linked && !hunk
          ? "Linked lines changed. Choose a diff hunk."
          : "";

      this.update({ hunks, hunk, busy: false, detail });
    } catch {
      if (version === this.#version) this.update({ busy: false, error: loadError });
    }
  }

  chooseHunk(key: string) {
    if (this.#view.saving) return;
    const hunk = this.#view.hunks.find((h) => h.key === key);

    if (hunk) this.update({ hunk, detail: "" });
  }

  async save(state: FixDecision["state"]) {
    const { commit, file, hunk, summary, busy, saving } = this.#view;

    if (!summary || busy || saving) return;
    const remove = state === "dismissed";

    const selection = remove
      ? {
          sha: this.#view.commits.find((c) => c.findingIds.includes(this.thread.id))?.sha ?? summary.sha,
          file: fixHash(""),
          hunk: fixHash(""),
        }
      : commit && file && hunk
        ? { sha: commit.sha, file: fixHash(file.path), hunk: hunk.key }
        : undefined;

    if (!selection?.sha) return;
    const version = ++this.#version;

    const record: FixDecision = {
      ...selection,
      state,
      head: this.index.comparison.head,
      base: this.index.comparison.base,
      finding: findingRevision(this.thread),
    };

    this.update({ saving: true, error: "" });
    let failure = "Could not verify the review. Refresh the pull request, then retry.";

    try {
      if (!remove) await this.index.verify(this.thread);

      if (version !== this.#version) return;
      failure = "Could not save this decision. Check device storage, then retry.";
      const current = await this.index.api.read(this.key);

      if (version !== this.#version) return;

      if (current !== this.#raw) {
        this.update({ saving: false, error: "The decision changed. Reload the fix before saving." });

        return;
      }

      const raw = JSON.stringify(record);
      await this.index.api.write(this.key, raw);

      if (version !== this.#version) return;
      this.#raw = raw;
      this.update({ saved: record, summary: this.summary(this.#view, record), saving: false });

      if (remove || !this.#open) this.open(this.#open);
    } catch {
      if (version === this.#version) this.update({ saving: false, error: failure });
    }
  }
}

export function fixControls(review: FixReview, view: FixView) {
  const { commit, file, hunk, saved, summary } = view;
  const linked = saved && saved.state !== "dismissed";

  const same =
    linked && saved.sha === commit?.sha && file && saved.file === fixHash(file.path) && saved.hunk === hunk?.key;

  const { repository, head } = review.index.comparison;

  const diff =
    commit && file && hunk && repository
      ? `https://github.com/${repository}/commit/${commit.sha}#diff-${fixHash(file.path)}${hunk.anchor}`
      : "";

  const other = linked && summary?.hint && summary.hint.sha !== commit?.sha ? summary.hint : undefined;

  return {
    diff,
    other,
    confirm: !linked || (same && !summary?.confirmed),
    notice:
      summary?.changed && saved
        ? saved.head !== head
          ? `The PR moved from ${saved.head.slice(0, 7)} to ${head.slice(0, 7)}. Check the fix again.`
          : "The base or finding changed. Check the fix again."
        : "",
    change: same && !summary?.changed ? "" : linked ? "Update link" : "Link change",
    remove: summary?.sha ? (linked ? "Remove link" : "Dismiss suggestion") : "",
    commits: view.commits.map((c) => ({
      value: c.sha,
      label: `${c.sha.slice(0, 7)} ${c.subject}`,
      tooltip: c.subject,
      ...(c.findingIds.includes(review.thread.id) && { suffix: "Proposed" }),
    })),
    files: view.files.map((f) => ({ value: f.path, label: f.path, tooltip: f.path })),
    hunks: view.hunks.map((h) => ({ value: h.key, label: h.label })),
  };
}
