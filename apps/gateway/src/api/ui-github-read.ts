import {
  checks,
  commits,
  diff,
  files,
  githubFailure,
  jobLog,
  jobs,
  metadataPage,
  pullRequestAvatar,
  pullRequestImage,
  readScope,
  reviewDraft,
  reviewThreads,
  timeline,
  watchPullRequest,
} from "../github/index.ts";
import type { GatewayCore } from "../core/core.ts";
import type { UiHandlers } from "./ui-service.ts";
import type { github } from "@canopy/contracts";

export function githubReadHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "listPullRequestTimeline"
  | "getPullRequestAvatar"
  | "getPullRequestImage"
  | "listPullRequestReviewThreads"
  | "getPullRequestReviewDraft"
  | "getPullRequestMetadata"
  | "listPullRequestChecks"
  | "listPullRequestCheckJobs"
  | "getPullRequestJobLog"
  | "listPullRequestCommits"
  | "listPullRequestFiles"
  | "getPullRequestDiff"
  | "watchPullRequest"
  | "preparePullRequestContext"
> {
  const read = async <T>(
    request: github.PullRequestPageRequest,
    kind: string,
    use: (scope: Awaited<ReturnType<typeof readScope>>) => Promise<T>,
  ) => {
    try {
      return await use(await readScope(core.github.accounts.prs, request, kind));
    } catch (cause) {
      throw githubFailure(cause);
    }
  };

  return {
    getPullRequestImage: async (r) => {
      try {
        return await pullRequestImage(core.github.accounts.prs, r);
      } catch (cause) {
        throw githubFailure(cause);
      }
    },
    getPullRequestAvatar: async (r) => {
      try {
        return await pullRequestAvatar(core.github.accounts.prs, r);
      } catch (cause) {
        throw githubFailure(cause);
      }
    },
    listPullRequestTimeline: (r) => read(r, "timeline", timeline),
    listPullRequestReviewThreads: (r) => read(r, "reviews", reviewThreads),
    getPullRequestReviewDraft: (r) => read(r, "pending", reviewDraft),
    getPullRequestMetadata: (r) => read(r, "metadata", metadataPage),
    listPullRequestChecks: (r) => read(r, "checks", checks),
    listPullRequestCheckJobs: (r) => read(r, "jobs", jobs),
    getPullRequestJobLog: (r) => read(r, "log", jobLog),
    // Older projections (including conditional REST hits) have no finding IDs.
    listPullRequestCommits: (r) => read(r, "commits-v2", commits),
    listPullRequestFiles: (r) => read(r, "files", files),
    getPullRequestDiff: (r) => read(r, "diff", diff),
    watchPullRequest: (r, c) => watchPullRequest(core.github.accounts.prs, r, c.signal),
    preparePullRequestContext: async (r) => {
      try {
        return await core.github.prepareContext(r);
      } catch (cause) {
        throw githubFailure(cause);
      }
    },
  };
}
