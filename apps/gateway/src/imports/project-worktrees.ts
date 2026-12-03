import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { pathKey, pathStyle } from "../store/paths.ts";
import { adoptWorktree, mergeWorktrees } from "../worktrees/discovery.ts";
import type { WorkspaceRow } from "./candidates.ts";
import type { WorkerAnswers } from "./worker-answers.ts";

/** Only Git on the selected worker can establish that a T3 path is a worktree of the project's repository. */
export function projectWorktrees(core: GatewayCore, workerId: string, os: string, answers: WorkerAnswers) {
  async function inventory(workspace: ui.Workspace) {
    const rows = await coreRun(core, (store) =>
      store.listWorktrees(core[coreState].options.userId, workspace.projectId, workerId, workspace.id),
    );

    const refs = answers.worktrees(
      workspace,
      rows.map((row) => row.path),
    )?.refs;

    if (!refs || refs.worktreesDetail) return [];

    return mergeWorktrees(rows, refs, workspace)
      .filter((tree) => !tree.missing && !tree.prunable && !tree.locked && !tree.unavailableReason)
      .map((tree) => ({ tree, row: rows.find((row) => row.id === tree.id) }));
  }

  const cache = new Map<string, Awaited<ReturnType<typeof inventory>>>();

  return async (workspace: WorkspaceRow, directory: string) => {
    const place = create(ui.WorkspaceSchema, {
      id: workspace.id,
      rootPath: workspace.root_path,
      projectId: workspace.project_id,
      workerId,
    });

    let trees = cache.get(place.id);

    if (!trees) {
      trees = await inventory(place);
      cache.set(place.id, trees);
    }

    const keyOf = (path: string) => pathKey(path, pathStyle(os, path), os);
    const key = keyOf(directory);
    const match = trees.find(({ tree }) => keyOf(tree.path) === key);

    if (!match) return undefined;

    return adoptWorktree(core, place, match.tree, match.row);
  };
}
