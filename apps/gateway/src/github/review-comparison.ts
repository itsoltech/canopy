import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import { file, projectFile, storedFile } from "./file-patch.ts";
import { GitHubHttpFailure } from "./http.ts";
import { changesUpdated, type ReadScope } from "./read-scope.ts";
import { viewedFiles } from "./viewed.ts";

const fileLimit = 300;
const commit = Schema.Struct({ sha: Schema.String });

const comparison = Schema.Struct({
  status: Schema.Literals(["ahead", "behind", "diverged", "identical"]),
  base_commit: Schema.optional(commit),
  merge_base_commit: Schema.NullOr(commit),
  behind_by: Schema.optional(Schema.Number),
  truncated: Schema.optional(Schema.Boolean),
  files: Schema.optional(Schema.Array(file)),
});

const result = Schema.Struct({
  comparisonState: Schema.Literals(["first", "unchanged", "rewritten", "unavailable", "limited", "compared"]),
  items: Schema.Array(storedFile),
  truncated: Schema.Boolean,
});

type Comparison = typeof result.Type;

const empty = (comparisonState: Exclude<Comparison["comparisonState"], "compared">): Comparison => ({
  comparisonState,
  items: [],
  truncated: false,
});

function projectComparison(raw: Schema.JsonObject, reviewed: string): Comparison {
  const value = Schema.decodeUnknownSync(comparison)(raw);

  // Compare reports the diff from the merge base. A rebase can make that a different starting point.
  if (
    value.status !== "ahead" ||
    value.merge_base_commit?.sha !== reviewed ||
    (value.base_commit && value.base_commit.sha !== reviewed) ||
    value.behind_by
  )
    return empty("rewritten");

  if (!value.files || (!value.files.length && value.truncated)) return empty("limited");

  if (!value.files.length) return empty("unchanged");

  return {
    comparisonState: "compared",
    items: value.files.slice(0, fileLimit).map(projectFile),
    truncated: !!value.truncated || value.files.length >= fileLimit,
  };
}

async function loadComparison(scope: ReadScope): Promise<Comparison> {
  const { pr, head, prs } = scope;
  const reviewed = pr.reviewed_sha;

  if (!reviewed) return empty("first");

  if (!/^[a-f0-9]{40}$/.test(reviewed) || !/^[a-f0-9]{40}$/.test(head)) throw changesUpdated();

  if (reviewed === head) return empty("unchanged");

  try {
    // GitHub includes the aggregate files only on page one. The Link header pages commits.
    const saved = await prs.client.read(
      scope.row.id,
      {
        repoScope: scope.repoScope,
        key: `patches:${pr.repository_id}:${pr.id}:review:${reviewed}:${head}`,
        path: `${scope.root}/compare/${reviewed}...${head}?per_page=1&page=1`,
        ttl: 86_400_000,
        project: async (value) => Schema.decodeUnknownSync(Schema.JsonObject)(projectComparison(value, reviewed)),
      },
      scope.request.refresh,
    );

    return Schema.decodeUnknownSync(result)(saved.payload);
  } catch (cause) {
    if (!(cause instanceof GitHubHttpFailure)) throw cause;

    if (cause.status === 404) return empty("unavailable");

    if (cause.reason === "response_too_large") return empty("limited");

    throw cause;
  }
}

function comparisonDetail(value: Comparison) {
  if (value.items.length === fileLimit) return "GitHub shows up to 300 files. Check all commits for more changes.";

  if (value.truncated)
    return "GitHub may have omitted files from this comparison. Review all commits before marking this version.";

  if (value.items.some((f) => f.patch_state === "truncated" || f.patch_state === "unavailable"))
    return "Some diffs are incomplete. Open the files on GitHub.";

  return "";
}

const invalidComparison = () =>
  new ConnectError("These filters can't be combined. Refresh the files, then retry.", Code.InvalidArgument);

export function sinceReview(scope: ReadScope, target: "files" | "diff") {
  const r = scope.request;

  if (!r.sinceReview) {
    if (r.reviewedSha) throw invalidComparison();

    return false;
  }

  if (!r.headSha || !r.baseSha) throw changesUpdated();

  if (r.commitSha || r.cursor || r.author || r.kind || r.oldestFirst) throw invalidComparison();

  if (target === "files") {
    if (r.reviewedSha || r.resourceId || r.path) throw invalidComparison();
  } else {
    if (r.resourceId !== "0" || !r.path) throw invalidComparison();

    if (!r.reviewedSha || r.reviewedSha !== scope.pr.reviewed_sha) throw changesUpdated();
  }

  return true;
}

async function comparisonViewed(scope: ReadScope) {
  try {
    return await viewedFiles(scope.prs, scope.row, scope.pr, scope.head, scope.snapshot.baseSha, scope.request.refresh);
  } catch (cause) {
    if (cause instanceof ConnectError && cause.code === Code.Unavailable) return undefined;

    throw cause;
  }
}

export async function reviewComparison(scope: ReadScope, target: "files" | "diff") {
  const { accounts, client } = scope.prs;
  const value = await loadComparison(scope);
  // A Compare 404 invalidates the repository cache. Verify PR access again before calling a commit unavailable.
  using fence = client.memory.capture(accounts.owner, scope.row.id, scope.repoScope);
  const viewed = target === "files" && value.items.length ? await comparisonViewed(scope) : undefined;
  await scope.fresh();
  const current = await accounts.run((s) => s.prOwned(accounts.owner, scope.pr.id));
  fence.check();

  if (current.reviewed_sha !== scope.pr.reviewed_sha || current.node_id !== scope.pr.node_id) throw changesUpdated();

  if (target === "diff" && value.comparisonState !== "compared") throw changesUpdated();

  // Page zero cannot serve as a review comment anchor on the ordinary pull request diff.
  return { ...value, page: 0, next: "", viewed, detail: comparisonDetail(value) };
}
