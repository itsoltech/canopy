import { threadPullRequestsKey, threadPullRequestsMaxAgeMs } from "#lib/shared/bff-reads.ts";
import { queries, SharedRead } from "#lib/shared/queries.svelte.ts";
import { pullRequests } from "./api.ts";

export function readThreadPullRequests(threadId: string, offset = 0) {
  return new SharedRead(
    queries,
    threadPullRequestsKey(threadId, offset),
    () => pullRequests(threadId, 20, offset),
    threadPullRequestsMaxAgeMs,
  );
}
