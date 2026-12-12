import { runNativePrBrowse, runNativePrLinked, type NativePrJob, type ProjectPrPage } from "./project-pr-page.ts";
import type { NativePrBrowse, NativePrLinked, NativePrWave } from "./project-pr-query.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";

const maxLinkedBatchSize = 10;

interface NativeRequest {
  read: NativePrBrowse;
  numbers: number[] | undefined;
}

export async function runNativePrJobs(
  prs: GitHubPullRequests,
  jobs: readonly (NativeRequest & NativePrJob)[],
  control: NativePrWave,
) {
  const browse = new Map<NativePrBrowse, NativePrJob>();
  const linked = new Map<NativePrLinked, NativePrJob>();

  for (const job of jobs) {
    const { read, numbers } = job;

    if (!numbers) browse.set(read, job);
    else
      for (let i = 0; i < numbers.length; i += maxLinkedBatchSize) {
        const chunk = { ...read, numbers: numbers.slice(i, i + maxLinkedBatchSize) };
        linked.set(chunk, job);
      }
  }

  await Promise.all([
    runNativePrBrowse(prs, browse, control),
    runNativePrLinked(prs, [...linked.keys()], linked, control),
  ]);
}

/** Reassemble exactly the same pages and linked chunks as the live request, without dispatching HTTP. */
export async function cachedNativePrPages(
  prs: GitHubPullRequests,
  requests: readonly NativeRequest[],
  signal: AbortSignal,
) {
  const hits = new Map<NativePrBrowse, ProjectPrPage>();

  const jobs = requests.map(({ read, numbers }) => ({
    read,
    numbers,
    signal,
    finish(page: ProjectPrPage) {
      // A page cap is known coverage. Missing continuations, failed chunks and malformed rows are misses.
      if (
        !page.verifiedAt ||
        page.diagnostics?.some(({ reason }) => reason !== "metadata_unavailable" && reason !== "page_limit")
      )
        return;
      hits.set(read, page);
    },
  }));

  await runNativePrJobs(prs, jobs, { signal, cacheOnly: true });
  signal.throwIfAborted();
  // Keep failed authorizations on the normal read path, which isolates repository failures and retries token rotation.
  const reads = [...hits.keys()];
  const access = await Promise.allSettled(reads.map((read) => read.authorize()));
  signal.throwIfAborted();

  for (const [i, read] of reads.entries()) if (access[i]?.status !== "fulfilled") hits.delete(read);

  return hits;
}
