import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { getResearch } from "../store/autoresearch.ts";
import {
  finishResearchArchive,
  pendingResearchArchives,
  removeResearch,
  researchDeleted,
  researchThreads,
} from "../store/autoresearch-threads.ts";
import { retainResearchTree } from "../store/autoresearch-worktrees.ts";
import { ownerModuleEnabled } from "../store/module-access.ts";
import { authorizeArchiveSelection } from "../store/thread-lifecycle.ts";
import { queueResearchCleanup } from "./autoresearch-cleanup.ts";
import { readState } from "./autoresearch-state.ts";
import { queueResearchWorktrees } from "./autoresearch-worktrees.ts";
import { coreBroadcastThread, coreLog } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreArchiveThread } from "./core-threads.ts";
import type { GatewayCore } from "./core.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";

async function archiveRun(core: GatewayCore, id: string) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  await actions.transaction(async () => {
    if (!(await actions.run(ownerModuleEnabled(userId, "threads")))) return;
    const threads = await actions.run(researchThreads(userId, id));

    for (const thread of threads) {
      if (thread.done || thread.children || (!thread.deleted && thread.busy)) continue;

      if (thread.preserve) await actions.run(retainResearchTree(userId, thread.id));
      else if (!thread.archived && !thread.deleted)
        await coreArchiveThread(
          core,
          thread.id,
          true,
          "agent",
          "tree",
          authorizeArchiveSelection(new Set([thread.id])),
        );

      await actions.run(finishResearchArchive(userId, thread.id));
    }

    await queueResearchWorktrees(core, id);
  });
}

// Rotate through pending runs so one busy family cannot block later archives.
export async function archiveResearch(core: GatewayCore, cursor: string) {
  const { actions, options } = core[coreState];
  const runs = await actions.run(pendingResearchArchives(options.userId, cursor));

  for (const { id } of runs) {
    if (core.autoresearch.busy(id)) continue;

    try {
      await archiveRun(core, id);
    } catch {
      coreLog(core, "Couldn’t archive research threads for " + id + ". Retrying.");
    }
  }

  return runs.length === 16 ? (runs.at(-1)?.id ?? "") : "";
}

export async function deleteResearch(core: GatewayCore, id: string) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  return actions.transaction(async () => {
    await requireThreadModule(core);
    const row = await actions.run(getResearch(userId, id));

    if (!row) {
      if (await actions.run(researchDeleted(userId, id))) return {};
      throw new InvalidError("Research run not found. Refresh the list.");
    }

    if (row.status === "running" || row.status === "paused")
      throw new InvalidError("Stop the run or wait for it to finish before deleting it.");

    if (core.autoresearch.busy(row.id))
      throw new InvalidError("Wait for the current research step to finish, then try again.");

    const state = readState(row.stateJson);

    if (state.poolRequests?.length)
      throw new InvalidError("Wait for Canopy to release the pool workers, then try again.");

    const threads = await actions.run(researchThreads(userId, row.id));

    if (threads.some((t) => !t.deleted && t.children))
      throw new InvalidError("A research thread has side threads. Review and remove those side threads first.");

    if (threads.some((t) => !t.deleted && t.busy))
      throw new InvalidError("A research thread is still busy. Wait for it to finish, then try again.");

    await queueResearchCleanup(core, state);

    for (const thread of threads) {
      if (thread.deleted) continue;

      if (thread.preserve) {
        await actions.run(retainResearchTree(userId, thread.id));
        actions.defer(() => coreBroadcastThread(core, thread.id));
        continue;
      }

      const removed = await core.deleteThread(thread.id);

      if (removed.length !== 1 || removed[0] !== thread.id)
        throw new InvalidError("The research threads changed. Review them before deleting the run.");
    }

    await queueResearchWorktrees(core, row.id);
    await actions.run(removeResearch(userId, row.id, row.revision));
    core.hub.publishOverview(
      create(ui.OverviewUpdateSchema, {
        change: { case: "autoresearchDeleted", value: row.id },
      }),
    );

    return {};
  });
}
