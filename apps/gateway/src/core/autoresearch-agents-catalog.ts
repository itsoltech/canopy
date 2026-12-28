import { isDeepStrictEqual } from "node:util";
import { create } from "@bufbuild/protobuf";
import { ui, type ModelInfo } from "@canopy/contracts";
import {
  researchAgent,
  researchPermission,
  type ResearchAgent,
  type ResearchConfig,
} from "@canopy/domain/autoresearch";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { Schema } from "effect";
import { researchPlacement } from "../store/autoresearch-work.ts";
import { modelProblem } from "../store/models.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreCheckModel, coreForPickers, coreModelCatalogs } from "./core-models.ts";
import { coreCheckProvider } from "./core-threads.ts";
import type { GatewayCore } from "./core.ts";
import type { ResearchState } from "./autoresearch-state.ts";

const isProvider = Schema.is(researchAgent.fields.provider);
const changed = () => new InvalidError("The agent selection changed. Validate the setup again to review the models.");

type Model = Pick<ResearchAgent, "provider" | "profileId"> & { info: ModelInfo };

// Use the same model visibility, favorites, availability and pool-specific instances as the owner’s picker.
async function catalog(core: GatewayCore, config: ResearchConfig) {
  const { workspace, worker } = await core.worktrees.ownWorkspace(config.workspaceId);
  const { actions, options } = core[coreState];

  if (!worker.owned || !worker.online || worker.revokedAt || workspace.projectId !== config.projectId)
    throw new InvalidError("The research workspace is unavailable. Choose a workspace on a worker you own.");

  const [list] = await coreForPickers(core, await coreModelCatalogs(core, [worker.id]));

  if (
    !worker.appliedVersion ||
    list?.configVersion !== worker.appliedVersion ||
    worker.configVersion !== worker.appliedVersion
  )
    throw new InvalidError("The worker’s model list is out of date. Refresh the models and validate the setup again.");

  const models: Model[] = [];

  for (const { harness: provider, id: profileId, enabled, available } of worker.providerInstances) {
    if (
      !enabled ||
      !available ||
      !isProvider(provider) ||
      !supportsThreadPermission(provider, researchPermission(config), worker.os) ||
      !worker.providers.some((p) => p.provider === provider && p.available)
    )
      continue;

    const profile = list.profiles.find((p) => p.provider === provider && p.profileId === profileId);

    if (!profile || profile.detail) continue;

    for (const info of profile.models) {
      if (info.hidden || !info.id.trim() || modelProblem(undefined, provider, profileId, info.id, "")) continue;
      models.push({ provider, profileId, info });
    }
  }

  async function authorize({ provider, profileId }: Model) {
    const selected = { ...config, provider, profileId };

    if (!(await actions.run(researchPlacement(options.userId, worker.id, workspace.rootPath, selected))))
      throw new InvalidError(
        "This worker can’t use the selected agent. Choose a ready worker and its assigned profile.",
      );
  }

  return { models, authorize, workerId: worker.id, rootPath: workspace.rootPath };
}

function selected(models: readonly Model[], choice: Pick<ResearchAgent, "provider" | "profileId" | "model">) {
  const { provider, profileId, model } = choice;
  const profile = models.filter((item) => item.provider === provider && item.profileId === (profileId || "native"));

  const match =
    profile.find(({ info }) => info.id === model) ??
    profile.find(({ info }) => info.aliases.includes(model) || info.resolvedModel === model);

  if (!match)
    throw new InvalidError(
      "The selected model is unavailable. Refresh the worker’s models and choose a visible model.",
    );

  return match;
}

function effortFor({ info, provider, profileId }: Model, effort = "") {
  const value = effort || (info.efforts.includes(info.defaultEffort) ? info.defaultEffort : "");

  if (value && (!info.efforts.includes(value) || modelProblem(undefined, provider, profileId, info.id, value)))
    throw new InvalidError("The model doesn’t support this effort. Choose an available effort or use the default.");

  return value;
}

function coding({ info }: Model) {
  return /\b(code|coder|codex|coding|programming|software engineering)\b/i.test(
    [info.id, info.displayName, info.description].join(" "),
  );
}

function chooseSecondary(models: readonly Model[], primary: Model, role: "implementer" | "reviewer") {
  const alternatives = models.filter(
    ({ info }) => !info.legacy && (info.resolvedModel || info.id) !== (primary.info.resolvedModel || primary.info.id),
  );

  if (!alternatives.length)
    return {
      model: primary,
      reason: "This is the only eligible model. Each role uses its own thread.",
    };

  const preferred = alternatives.filter((model) =>
    role === "implementer" ? coding(model) : model.provider !== primary.provider,
  );

  const choices = preferred.length ? preferred : alternatives;
  const model = choices.find((item) => item.info.isDefault) ?? choices[0]!;

  const reason =
    role === "reviewer"
      ? model.provider !== primary.provider
        ? "A different provider checks the researcher’s evidence and sources."
        : "A second model checks the researcher’s evidence and sources."
      : coding(model)
        ? "The worker’s catalog lists this model for coding tasks."
        : "A second model turns the researcher’s hypotheses into experiments.";

  return { model, reason };
}

export async function resolveAgents(core: GatewayCore, config: ResearchConfig): Promise<ResearchConfig> {
  if (!config.autoAgents) {
    if (config.assignments) throw changed();

    return config;
  }

  if (config.scenarioPath !== undefined || (config.mode === "sources" && config.directed)) throw changed();
  const { models, authorize } = await catalog(core, config);
  const primary = selected(models, config);
  await authorize(primary);

  const researcher: ResearchAgent = {
    role: "researcher",
    provider: primary.provider,
    profileId: primary.profileId,
    model: config.model,
    effort: effortFor(primary, config.effort),
    reason: "Your selected model develops hypotheses and writes the report.",
  };

  const role = config.mode === "measure" ? "implementer" : "reviewer";
  const { model, reason } = chooseSecondary(models, primary, role);
  await authorize(model);

  const secondary: ResearchAgent = {
    role,
    provider: model.provider,
    profileId: model.profileId,
    model: model.info.id,
    effort: model === primary ? researcher.effort : effortFor(model),
    reason,
  };

  const resolved = { ...config, assignments: [researcher, secondary] };
  delete resolved.implementerModel;
  delete resolved.implementerEffort;
  delete resolved.reviewerModel;
  delete resolved.reviewerEffort;

  if (role === "implementer") resolved.directed = true;

  return resolved;
}

export async function verifyAgents(core: GatewayCore, config: ResearchConfig): Promise<void> {
  if (!config.autoAgents && !config.assignments) return;

  if (!config.autoAgents || !config.assignments || config.assignments.length !== 2) throw changed();

  // Validate and Start both receive untrusted settings. Recompute every role and its explanation.
  const expected = await resolveAgents(core, config);

  if (
    expected.directed !== config.directed ||
    config.implementerModel ||
    config.implementerEffort ||
    config.reviewerModel ||
    config.reviewerEffort ||
    !isDeepStrictEqual(config.assignments, expected.assignments)
  )
    throw changed();

  // prepareResearch already checked the primary selection with the thread admission rules.
  const { workspaceId, projectId } = config;
  const { provider, profileId, model, effort } = config.assignments[1]!;
  await coreCheckProvider(
    core,
    create(ui.CreateThreadRequestSchema, {
      workspaceId,
      projectId,
      provider,
      providerProfileId: profileId,
      permissionMode: researchPermission(config),
    }),
  );
  await coreCheckModel(core, { provider, profileId, workspaceId }, model, effort);
}

// A new favorite or default must never silently change providers during a long run.
export async function requireAssignedAgent(core: GatewayCore, state: ResearchState, agent: ResearchAgent) {
  const current = await catalog(core, state.run.config);
  const model = selected(current.models, agent);

  if (
    current.workerId !== state.workerId ||
    current.rootPath !== state.rootPath ||
    effortFor(model, agent.effort) !== agent.effort
  )
    throw changed();

  await current.authorize(model);
}
