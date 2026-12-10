import { claimThreadCreationRecovery } from "../store/thread-creation-admission.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState } from "./core-context.ts";
import { coreStartThread } from "./core-threads.ts";
import type { GatewayCore } from "./core.ts";

/** An archive may cancel the original CreateThread before the worker ever sees it.
 * Only new user work recreates that session; unarchive and cleanup ACK alone do nothing. */
export async function recoverThreadCreation(core: GatewayCore, threadId: string): Promise<void> {
  await core[coreState].actions.transaction(async () => {
    const ready = await core[coreState].actions.run(
      claimThreadCreationRecovery(core[coreState].options.userId, threadId),
    );

    if (!ready.length) return;
    // Reuse the pinned fork point, current settings and scratch/worktree placement from the stored thread.
    await coreStartThread(core, await coreRun(core, (s) => s.thread(threadId)));
  });
}
