import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { QueryCache } from "@canopy/domain/shared-query";
import { linkedWorktreeOptions, revalidateWorktreeLink } from "../src/lib/features/worktrees/refs-cache.ts";
import { SharedRead } from "../src/lib/shared/queries.svelte.ts";

const worktreeId = "new-worktree";

const beforeCreation = create(ui.ListGitRefsResponseSchema, {
  supported: true,
  refs: { isRepo: true, currentBranch: "main" },
});

for (const exists of [true, false]) {
  test(`a worktree link waits for Git started after the link (fresh listing ${exists ? "includes" : "omits"} it)`, async () => {
    const cache = new QueryCache();
    const key = "ListGitRefs:workspace";
    const first = Promise.withResolvers<ui.ListGitRefsResponse>();
    const fresh = Promise.withResolvers<ui.ListGitRefsResponse>();
    const freshPublished = Promise.withResolvers<void>();
    const worktrees = exists ? [{ id: worktreeId, branch: "feature/new-worktree" }] : [];
    let calls = 0;
    const fetch = () => (++calls === 1 ? first.promise : fresh.promise);
    const read = new SharedRead(cache, key, fetch);
    const staleStates: ReturnType<typeof linkedWorktreeOptions>[] = [];
    let checking: Promise<void> | undefined;

    cache.set(key, beforeCreation);

    const stop = cache.watch<ui.ListGitRefsResponse>(
      key,
      fetch,
      () => {
        const snapshot = read.snapshot;

        if (snapshot.stale && !snapshot.loading) staleStates.push(linkedWorktreeOptions(snapshot, worktreeId));

        if (calls === 2 && !snapshot.stale && !snapshot.loading) freshPublished.resolve();
      },
      -1,
    );

    try {
      expect(calls).toBe(1);
      expect(read.data?.refs?.currentBranch).toBe("main");

      checking = revalidateWorktreeLink(read, worktreeId);
      expect(read.snapshot.stale).toBe(true);
      expect(calls).toBe(1);
      expect(linkedWorktreeOptions(read.snapshot, worktreeId)).toEqual({ loading: true, worktree: undefined });

      first.resolve(beforeCreation);
      await checking;
      expect(calls).toBe(2);
      expect(staleStates).toEqual([{ loading: true, worktree: undefined }]);
      expect(linkedWorktreeOptions(read.snapshot, worktreeId)).toEqual({ loading: true, worktree: undefined });

      fresh.resolve(create(ui.ListGitRefsResponseSchema, { ...beforeCreation, worktrees }));
      await freshPublished.promise;

      const result = linkedWorktreeOptions(read.snapshot, worktreeId);
      expect(result.loading).toBe(false);

      if (exists) expect(result.worktree).toMatchObject({ id: worktreeId, branch: "feature/new-worktree" });
      else expect(result.worktree).toBeUndefined();
    } finally {
      first.resolve(beforeCreation);
      fresh.resolve(beforeCreation);
      await checking?.catch(() => {});
      stop();
      cache.dispose();
    }
  });
}
