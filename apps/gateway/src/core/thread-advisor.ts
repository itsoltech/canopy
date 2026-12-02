import type { AdvisorConfig } from "@canopy/contracts";
import { advisorProblem } from "../store/thread-advisor.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreCheckModel } from "./core-models.ts";
import { coreWorkers } from "./core-providers.ts";
import type { GatewayCore } from "./core.ts";

export function checkAdvisor(advisor?: AdvisorConfig): void {
  const problem = advisorProblem(advisor);

  if (problem) throw new InvalidError(problem);
}

export async function checkAdvisorPlacement(
  core: GatewayCore,
  advisor: AdvisorConfig | undefined,
  workspaceId: string,
) {
  checkAdvisor(advisor);

  if (!advisor?.model || !workspaceId) return;
  const profileId = advisor.providerProfileId || "native";
  const owner = core[coreState].options.userId;
  const projects = await coreRun(core, (store) => store.listProjects(owner));

  const workerId = projects
    .flatMap((project) => project.workspaces)
    .find((workspace) => workspace.id === workspaceId)?.workerId;

  const worker = (await coreWorkers(core)).find((item) => item.id === workerId);

  if (
    worker &&
    worker.appliedVersion !== 0n &&
    !worker.providerInstances.some((p) => p.harness === advisor.provider && p.id === profileId && p.enabled)
  )
    throw new InvalidError("Choose an advisor instance enabled on this worker.");

  await coreCheckModel(core, { workspaceId, provider: advisor.provider, profileId }, advisor.model, advisor.effort);
}
