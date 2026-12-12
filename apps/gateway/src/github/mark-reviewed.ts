import { create } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { githubFailure } from "./http.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { changesUpdated, readScope } from "./read-scope.ts";

/** This is a private Canopy write. GitHub only verifies the revision and the owner's read access. */
export async function markReviewed(prs: GitHubPullRequests, request: github.MarkPullRequestReviewedRequest) {
  const { pullRequestId, headSha, baseSha, expectedReviewedSha, accountId, accessRevision } = request;

  if (!/^[a-f0-9]{40}$/.test(headSha) || !/^[a-f0-9]{40}$/.test(baseSha))
    throw new ConnectError(
      "Choose a version of this pull request. Refresh the files, then retry.",
      Code.InvalidArgument,
    );

  try {
    const { accounts } = prs;
    const snapshot = await prs.get(pullRequestId, true);

    if (snapshot.stale || snapshot.accountId !== accountId || snapshot.accessRevision !== accessRevision)
      throw changesUpdated();

    const { pr, row, mapping } = await readScope(
      prs,
      create(github.PullRequestPageRequestSchema, { pullRequestId, headSha, baseSha }),
      "mark-reviewed",
      true,
      snapshot,
    );

    await accounts.run((s) =>
      s.prMarkReviewed(accounts.owner, pr, row, mapping.revision, expectedReviewedSha, headSha, baseSha),
    );

    return create(github.MarkPullRequestReviewedResponseSchema, { reviewedSha: headSha });
  } catch (cause) {
    throw githubFailure(cause);
  }
}
