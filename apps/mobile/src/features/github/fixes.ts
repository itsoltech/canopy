import { createContext, useMemo } from "react";
import { File, Paths } from "expo-file-system";
import type { github } from "@canopy/contracts";
import { FixIndex, fixComparison } from "@canopy/client-state/github-fixes";
import { useSession } from "../../state/session";

export const FindingTarget = createContext<
  | {
      prepare: ((thread: github.PullRequestReviewThread) => void) | undefined;
      busy: boolean;
    }
  | undefined
>(undefined);

export const ReviewFixes = createContext<FixIndex | undefined>(undefined);

// The key already includes the pairing, account, access revision, PR and discussion.
// Never write code, file names or the review text to the device.
function decisionFile(key: string) {
  return new File(Paths.document, key + ".json");
}

export function useFixIndex(snapshot: github.PullRequestSnapshot) {
  const { client, session } = useSession();
  const owner = session ? `${session.fingerprint}.${session.deviceId}` : "";

  const { scope, id, head, base, repository } = fixComparison(snapshot, owner);
  const stale = snapshot.stale;

  return useMemo(() => {
    if (!client || !owner || stale || !head || !base) return;

    return new FixIndex({ scope, id, head, base, repository }, owner, {
      commits: (r) => client.api.listPullRequestCommits(r),
      files: (r) => client.api.listPullRequestFiles(r),
      diff: (r) => client.api.getPullRequestDiff(r),
      reviews: (r) => client.api.listPullRequestReviewThreads(r),
      refresh: (pullRequestId) => client.api.refreshPullRequest({ pullRequestId }),
      read: async (key) => {
        const file = decisionFile(key);

        return file.exists ? file.text() : null;
      },
      write: async (key, raw) => {
        const file = decisionFile(key);

        if (!file.exists) file.create();
        await file.write(raw);
      },
    });
  }, [client, owner, scope, id, head, base, repository, stale]);
}
