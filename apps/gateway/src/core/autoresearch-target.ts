import {
  advancedResearch,
  researchPermission,
  type ResearchConfig,
  type ResearchNode,
} from "@canopy/domain/autoresearch";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { evaluatorPlacement, researchPlacement } from "../store/autoresearch-work.ts";
import type { ResearchState } from "./autoresearch-state.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export async function researchTarget(
  core: GatewayCore,
  config: ResearchConfig,
  previous?: ResearchState,
  planning = false,
) {
  const { project, workspace, worker } = await core.worktrees.ownWorkspace(config.workspaceId);
  const scratch = project.kind === "scratch";

  if (
    project.id !== config.projectId ||
    project.archivedAt ||
    !worker.owned ||
    worker.revokedAt ||
    (scratch && config.mode !== "sources") ||
    (previous && (previous.rootPath !== workspace.rootPath || previous.workerId !== worker.id))
  )
    throw new InvalidError("Choose an active project and a workspace on a worker you own.");

  const link = core.link.connections.get(worker.id);

  if (!link?.isOpen) throw new InvalidError("The research worker is offline. Reconnect it and try again.");

  if (!scratch && !link.hello.capabilities.includes("worktrees"))
    throw new InvalidError("Choose a worker that supports Git worktrees.");

  if (!planning && !supportsThreadPermission(config.provider, researchPermission(config), worker.os))
    throw new InvalidError("This agent can’t use these permissions on this worker. Choose another permission mode.");

  if (
    !planning &&
    config.mode === "measure" &&
    ![advancedResearch(config) ? "autoresearch_v2" : "autoresearch_v1", "full_access"].every((key) =>
      link.hello.capabilities.includes(key),
    )
  )
    throw new InvalidError("Choose an updated worker with Full access enabled to run the evaluator.");

  return { workerId: worker.id, rootPath: workspace.rootPath, scratch, name: worker.name };
}

export async function requireResearchPlacement(core: GatewayCore, state: ResearchState) {
  const { actions, options } = core[coreState];

  const allowed = await actions.run(
    researchPlacement(options.userId, state.workerId, state.rootPath, state.run.config),
  );

  if (!allowed)
    throw new InvalidError("The research workspace is unavailable. Choose a ready worker and its assigned profile.");
}

export async function requireEvaluatorPlacement(
  core: GatewayCore,
  state: ResearchState,
  node: ResearchNode,
  rootPath: string,
) {
  const { actions, options } = core[coreState];
  const { config } = state.run;
  const { fleet } = config;
  const { workspaceId, workerId } = node;

  const placement = await actions.run(
    evaluatorPlacement(options.userId, config.projectId, workspaceId, workerId, rootPath),
  );

  if (
    !fleet ||
    !placement ||
    (node.pool
      ? !fleet.pool || !node.leaseId || node.leaseId !== placement.lease
      : !fleet.workspaceIds.includes(workspaceId))
  )
    throw new InvalidError("A research worker changed workspaces. Validate the worker selection again.");
}
