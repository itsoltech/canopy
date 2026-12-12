import { getContext, setContext, untrack } from "svelte";
import { github } from "@canopy/contracts";
import { FixIndex, fixComparison, fixScope } from "@canopy/client-state/github-fixes";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import * as api from "./api.ts";

const key = Symbol("review-fixes");

interface FixTarget {
  index(): FixIndex | undefined;
  prepare(): ((thread: github.PullRequestReviewThread) => void) | undefined;
  busy(): boolean;
}

export function provideFixes(
  snapshot: () => github.PullRequestSnapshot | undefined,
  prepare: FixTarget["prepare"],
  busy: FixTarget["busy"],
) {
  const capabilities = useGatewayCapabilities();
  const owner = $derived(capabilities?.clientPreferencesScope ?? "");

  const comparison = $derived.by(() => {
    const data = snapshot();

    if (!data || !owner || data.stale || !data.summary?.headSha || !data.baseSha) return "";

    return JSON.stringify([fixScope(data, owner), data.summary.headSha, data.baseSha]);
  });

  const index = $derived.by(() => {
    if (!comparison) return;
    const value = untrack(snapshot);

    if (!value) return;

    return new FixIndex(fixComparison(value, owner), owner, {
      commits: (r) => api.page("commits", github.PullRequestCommitsPageSchema, r),
      files: (r) => api.page("files", github.PullRequestFilesPageSchema, r),
      diff: (r) => api.page("diff", github.PullRequestDiffSchema, r),
      reviews: (r) => api.page("reviews", github.PullRequestReviewThreadsPageSchema, r),
      refresh: (id) => api.pullRequest(id, true),
      read: async (id) => localStorage.getItem(id),
      write: async (id, raw) => localStorage.setItem(id, raw),
    });
  });

  setContext<FixTarget>(key, { index: () => index, prepare, busy });
}

export const useFixes = () => getContext<FixTarget | undefined>(key);
