import { setImmediate } from "node:timers/promises";
import type { GitHubAccounts } from "./accounts.ts";
import type { ProjectionScope } from "./store-pr-projection.ts";

const PAGE_SIZE = 16;

type Publish = (ids: readonly string[]) => Promise<void>;

/** A cache invalidation commits atomically, but its notifications can drain in smaller batches. */
export function publishInBatches(publish: Publish): Publish {
  return async (ids) => {
    for (let i = 0; i < ids.length; i += PAGE_SIZE) {
      if (i) await setImmediate();
      await publish(ids.slice(i, i + PAGE_SIZE));
    }
  };
}

export async function refreshProjections({ run, owner }: GitHubAccounts, publish: Publish, scope: ProjectionScope) {
  const pr = "pr" in scope ? scope.pr : undefined;
  const revisionChanged = "revisionChanged" in scope && scope.revisionChanged;
  const published: string[] = [];
  let after: string | undefined;

  for (;;) {
    const page = await run((s) => s.prThreads(owner, scope, after, PAGE_SIZE));
    const ids: string[] = [];

    try {
      for (const { id, stale } of page) {
        const updated = stale && (await run((s) => s.prProject(owner, id, pr))).length;

        // Repository selection and disconnection advance revisions in the access transaction,
        // even when the new account exposes an identical summary.
        if (updated || revisionChanged) ids.push(id);
      }
    } finally {
      if (ids.length) {
        await publish(ids);
        published.push(...ids);
      }
    }

    if (page.length < PAGE_SIZE) return published;
    after = page.at(-1)!.id;
    await setImmediate();
  }
}
