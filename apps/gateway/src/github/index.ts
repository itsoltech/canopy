/** Public entry point for the gateway GitHub service and its consumers. */
export { GitHubAccounts } from "./accounts.ts";

export { getAgentAccess, setAgentAccess } from "./agent-access.ts";

export { pullRequestAvatar } from "./avatars.ts";

export { checks, jobs } from "./checks.ts";

export { githubCleanupProof } from "./cleanup-proof.ts";

export { waitForRead } from "./client.ts";

export { GitHubDetection } from "./detection.ts";

export { githubName } from "./discovery.ts";

export { commits, diff, files } from "./files.ts";

export { GitHubHttpFailure, githubFailure, type GitHubOptions } from "./http.ts";

export { pullRequestImage } from "./images.ts";

export { availableConnector } from "./installed-repositories.ts";

export { searchGitHubMentions } from "./issue-mentions.ts";

export { jobLog } from "./job-logs.ts";

export { markReviewed } from "./mark-reviewed.ts";

export { metadataPage } from "./metadata.ts";

export { repositoryPullRequests } from "./picker.ts";

export type { GitHubDetectionHost, GitHubHost, GitHubRuntime, GitHubServices } from "./ports.ts";

export { pruneGitHubCache } from "./prune-cache.ts";

export { graphErrors, readScope } from "./read-scope.ts";

export { uuid } from "./records.ts";

export { githubReleaseFetch } from "./release-fetch.ts";

export { repositoryName } from "./repository-accounts.ts";

export { reviewDraft } from "./review-draft.ts";

export { reviewThreads } from "./review-threads.ts";

export { Repository } from "./schemas.ts";

export { GitHubService } from "./service.ts";

export { GitHubStore } from "./store.ts";

export { timeline } from "./timeline-query.ts";

export { updateAccount } from "./update-account.ts";

export { watchPullRequest } from "./watch.ts";
