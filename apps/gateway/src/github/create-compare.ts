import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { github } from "@canopy/contracts";
import { Schema } from "effect";
import { describeError } from "../errors.ts";
import type { GitHubAccounts } from "./accounts.ts";

/** GitHub lists at most this many files in a comparison. */
const FILE_LIMIT = 300;
const COMMIT_LIMIT = 50;

const Author = Schema.NullOr(Schema.Struct({ login: Schema.String }));

const Comparison = Schema.Struct({
  total_commits: Schema.Number,
  behind_by: Schema.optional(Schema.Number),
  commits: Schema.Array(
    Schema.Struct({
      sha: Schema.String,
      author: Schema.optional(Author),
      commit: Schema.Struct({
        message: Schema.String,
        author: Schema.optional(
          Schema.NullOr(Schema.Struct({ name: Schema.optional(Schema.String), date: Schema.optional(Schema.String) })),
        ),
      }),
    }),
  ),
  files: Schema.optional(
    Schema.Array(
      Schema.Struct({
        filename: Schema.String,
        additions: Schema.optional(Schema.Number),
        deletions: Schema.optional(Schema.Number),
      }),
    ),
  ),
});

/** One cached read serves both the form preview and the agent draft for the same base and head. */
export const compareRead = (value: github.PullRequestCreateContext, perPage = 100, page = 1) => ({
  key: `create-compare:${value.repositoryId}:${value.baseSha}:${value.headSha}${page > 1 || perPage !== 100 ? `:${perPage}:${page}` : ""}`,
  path: `/repos/${value.repositoryName}/compare/${encodeURIComponent(value.baseSha)}...${encodeURIComponent(`${value.headRepositoryName.split("/")[0]}:${value.headRef}`)}?per_page=${perPage}${page > 1 ? `&page=${page}` : ""}`,
});

type Commit = (typeof Comparison.Type)["commits"][number];

/**
 * GitHub pages commits oldest first, so a long branch needs its last pages for the newest ones.
 * Two pages of `COMMIT_LIMIT` always hold the newest `COMMIT_LIMIT` commits.
 */
async function newestCommits(
  read: (perPage: number, page: number) => Promise<typeof Comparison.Type>,
  first: typeof Comparison.Type,
): Promise<readonly Commit[]> {
  if (first.total_commits <= first.commits.length) return first.commits;
  const last = Math.ceil(first.total_commits / COMMIT_LIMIT);
  const pages = await Promise.all([last - 1, last].flatMap((page) => (page > 0 ? [read(COMMIT_LIMIT, page)] : [])));

  return pages.flatMap((page) => page.commits);
}

function compareSummary(first: typeof Comparison.Type, oldestFirst: readonly Commit[]) {
  const files = first.files ?? [];

  return create(github.PullRequestCompareSchema, {
    totalCommits: first.total_commits,
    behindBy: first.behind_by ?? 0,
    changedFiles: files.length,
    additions: files.reduce((sum, file) => sum + (file.additions ?? 0), 0),
    deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
    filesTruncated: files.length >= FILE_LIMIT,
    commits: oldestFirst
      .toReversed()
      .slice(0, COMMIT_LIMIT)
      .map(({ sha, author, commit }) => {
        const date = commit.author?.date ? new Date(commit.author.date) : undefined;

        return {
          sha,
          title: commit.message.split("\n", 1)[0]?.trim() ?? "",
          author: author?.login || commit.author?.name || "",
          authoredAt: date && !Number.isNaN(date.getTime()) ? timestampFromDate(date) : undefined,
        };
      }),
  });
}

async function readCompare(accounts: GitHubAccounts, value: github.PullRequestCreateContext) {
  const read = async (perPage: number, page: number) =>
    Schema.decodeUnknownSync(Comparison)(
      (await accounts.prs.client.read(value.accountId, compareRead(value, perPage, page))).payload,
    );

  const first = await read(100, 1);
  const commits = await newestCommits(read, first);

  // The comparison names the branch, not a commit: a push since the form loaded answers for another head.
  if (commits.length && commits.at(-1)?.sha !== value.headSha) return undefined;

  return compareSummary(first, commits);
}

/**
 * The form's preview waits at most `waitMs` for GitHub. A slower read still fills the cache for the next
 * load, and a failure only leaves the preview out: the form itself never depends on it.
 */
export async function formCompare(
  accounts: GitHubAccounts,
  host: { log(message: string): void },
  value: github.PullRequestCreateContext,
  waitMs = 4000,
) {
  if (!value.published || !value.accountId || !value.baseSha || !value.headSha) return undefined;

  const reading = readCompare(accounts, value).catch((cause: unknown) => {
    host.log(`GitHub comparison for the pull request form of thread ${value.threadId} failed: ${describeError(cause)}`);

    return undefined;
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(resolve, waitMs, undefined)));

  try {
    return await Promise.race([reading, late]);
  } finally {
    clearTimeout(timer);
  }
}
