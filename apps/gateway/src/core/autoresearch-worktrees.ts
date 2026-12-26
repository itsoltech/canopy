import { queueResearchTrees } from "../store/autoresearch-worktrees.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export function queueResearchWorktrees(core: GatewayCore, id: string): Promise<void> {
  const { actions, options } = core[coreState];

  return actions.run(queueResearchTrees(options.userId, id));
}

export function cleanResearchWorktrees(core: GatewayCore, signal: AbortSignal): Promise<void> {
  return core.worktrees.cleanResearchWorktrees(signal);
}
