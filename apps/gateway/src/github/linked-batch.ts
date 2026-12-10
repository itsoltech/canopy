import { backgroundFailure } from "../background-failure.ts";
import type { github } from "@canopy/contracts";
import { SUMMARY_QUERY } from "./pull-request-query.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { githubFailure } from "./http.ts";
import { refreshReason } from "./last-known.ts";
import { Code, ConnectError } from "@connectrpc/connect";

/** Four full summaries per request bounds GitHub's nested connection cost and response size. */
const batchSize = 4;

const fields = SUMMARY_QUERY.slice(SUMMARY_QUERY.indexOf("viewerPermission"), SUMMARY_QUERY.lastIndexOf("}"))
  .trim()
  .slice(0, -1);

export async function refreshLinkedBatch(prs: GitHubPullRequests, refs: readonly github.PullRequestRef[]) {
  const { run, owner } = prs.accounts;
  const groups = new Map<string, github.PullRequestRef[]>();

  for (const ref of refs) {
    if (!(await run((s) => s.prRefreshClaim(owner, ref.id))).length) continue;

    try {
      const { row } = await prs.repositories.selected(ref.repositoryName);
      const group = groups.get(row.id) ?? [];
      group.push(ref);
      groups.set(row.id, group);
    } catch (cause) {
      const error = githubFailure(cause);
      await run((s) =>
        s.prRefreshFailed(
          owner,
          ref.repositoryName,
          ref.number,
          refreshReason(ref.repositoryName, error),
          error.code === Code.PermissionDenied,
        ),
      );
    }
  }

  for (const [account, group] of groups) {
    for (let start = 0; start < group.length; start += batchSize) {
      const batch = group.slice(start, start + batchSize);

      try {
        const { row } = await prs.repositories.selected(batch[0]!.repositoryName);

        if (row.id !== account) continue;

        const results = await prs.client.readBatch({
          accountId: account,
          accessRevision: row.revision,
          scopeKey: "linked-summary",
          repositories: batch.map((ref) => ({
            repositoryId: ref.repositoryId,
            repositoryName: ref.repositoryName,
            variables: { number: ref.number },
            authorize: async () => {
              const selected = await prs.repositories.selected(ref.repositoryName);

              if (
                selected.row.id !== account ||
                selected.row.revision !== row.revision ||
                selected.mapping.repository_id !== ref.repositoryId
              )
                throw new ConnectError("Repository access changed.", Code.FailedPrecondition);
            },
          })),
          fields,
          variableTypes: { number: "Int!" },
          operation: "CanopyLinkedPullRequests",
          priority: "background",
          ttl: 60_000,
          signal: AbortSignal.timeout(55_000),
        });

        let sharedFailure = false;

        for (const [i, ref] of batch.entries()) {
          const result = results[i]!;

          if (!result.ok) {
            const error = githubFailure(result.error);
            await run((s) =>
              s.prRefreshFailed(owner, ref.repositoryName, ref.number, refreshReason(ref.repositoryName, error), false),
            );
            sharedFailure ||= error.code === Code.ResourceExhausted || error.code === Code.Unavailable;
            continue;
          }

          const { source } = result;
          const { payload } = source;
          await prs
            .load(ref.repositoryName, ref.number, true, true, true, {
              accountId: account,
              revision: row.revision,
              payload,
              source,
            })
            .then(
              () => prs.pullRequestChanged(ref.id),
              // load records the refresh failure against the pull request.
              () => undefined,
            )
            .catch(backgroundFailure("Could not publish the refreshed pull request"));
        }

        if (sharedFailure) return;
      } catch (cause) {
        const error = githubFailure(cause);

        for (const ref of batch)
          await run((s) =>
            s.prRefreshFailed(
              owner,
              ref.repositoryName,
              ref.number,
              refreshReason(ref.repositoryName, error),
              error.code === Code.PermissionDenied,
            ),
          );

        // A shared budget/transport failure must not fan out into the remaining batches.
        return;
      }
    }
  }
}
