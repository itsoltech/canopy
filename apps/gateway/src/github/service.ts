import type { github } from "@canopy/contracts";
import { closeGatewayStep } from "../shutdown.ts";
import type { StoredQuote } from "../store/quotes.ts";
import { GitHubAccounts } from "./accounts.ts";
import { resolvePullRequestCitation } from "./citations.ts";
import { prepareContext } from "./context.ts";
import { createFormContext, prepareDraftContext } from "./create-context.ts";
import { createPullRequest, reconcileCreate } from "./create.ts";
import { GitHubDetection } from "./detection.ts";
import type { GitHubOptions } from "./http.ts";
import { mutationReceipt } from "./mutations.ts";
import type { GitHubHost, GitHubRuntime } from "./ports.ts";
import { PrCheckWatches } from "./pr-check-watches.ts";

/** Owner-scoped accounts, pull requests, checkout detection and agent CI watches. */
export class GitHubService {
  readonly accounts: GitHubAccounts;
  readonly detection: GitHubDetection;
  readonly checkWatches: PrCheckWatches;
  readonly #host: GitHubHost;

  constructor(host: GitHubHost, runtime: GitHubRuntime, owner: string, options?: GitHubOptions) {
    this.#host = host;
    this.accounts = new GitHubAccounts(
      runtime,
      owner,
      options,
      (ids) => host.publishThreads(ids),
      (id) => host.archiveMergedThread(id),
      () => this.checkWatches.beforeMergeArchive(),
    );
    this.checkWatches = new PrCheckWatches(this.accounts, host);
    this.detection = new GitHubDetection(this.accounts, host);
  }

  /**
   * Start all GitHub loops. During shutdown, checkWatches.stop() drains alongside backgroundTasks.stop()
   * after thread repairs stop. stopDetectionAndAccounts() shuts down the remaining loops independently.
   */
  start() {
    this.accounts.device.start();
    this.accounts.background.start();
    this.checkWatches.start();
    this.detection.start();
  }

  /** Check watches drain separately with the other note deliveries after thread repairs stop. */
  async stopDetectionAndAccounts() {
    try {
      await closeGatewayStep("GitHub PR detection", () => this.detection.stop());
    } finally {
      await this.accounts.stop();
    }
  }

  async listThreadPullRequests(request: github.ThreadPullRequestsRequest) {
    const { prs, run, owner } = this.accounts;
    const { threadId, pageSize, offset } = request;
    const result = await prs.list(threadId, pageSize, offset, true);
    this.detection.request(threadId, false, true);
    const detail = (await run((s) => s.detectionDetail(owner, threadId)))[0]?.detail;

    if (detail) result.detail = detail;
    prs.refreshStale(result);

    return result;
  }

  resolveCitation(thread: string, quote: StoredQuote) {
    return resolvePullRequestCitation(this.accounts, thread, quote);
  }

  prepareContext(request: github.PreparePullRequestContextRequest) {
    return prepareContext(this.accounts, this.#host, request);
  }

  createFormContext(request: github.PullRequestCreateContextRequest) {
    return createFormContext(this.accounts, this.#host, request);
  }

  prepareDraftContext(request: github.PullRequestCreateContextRequest) {
    return prepareDraftContext(this.accounts, this.#host, request);
  }

  createPullRequest(request: github.PullRequestMutationRequest, client: string, prepare = false) {
    return createPullRequest(this.accounts, this.#host, request, client, prepare);
  }

  async getMutation(request: github.PullRequestMutationRequestRef, client: string) {
    const accounts = this.accounts;
    const receipt = await accounts.mutations.get(request, client);

    if (!request.threadId || receipt.state !== "accepted") return receipt;
    const row = (await accounts.run((s) => s.mutationGet(accounts.owner, request.clientRequestId)))[0];

    if (row) {
      try {
        return mutationReceipt(await reconcileCreate(accounts, row));
      } catch {
        // Preserve the accepted mutation receipt for a later reconciliation.
      }
    }

    return receipt;
  }
}
