import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { researchConfig, type ResearchConfig } from "@canopy/domain/autoresearch";
import { Match, Schema } from "effect";
import { getResearch, insertResearch } from "../store/autoresearch.ts";
import { researchDeleted } from "../store/autoresearch-threads.ts";
import { deleteResearch } from "./autoresearch-lifecycle.ts";
import { withResearchFiles } from "./autoresearch-cleanup.ts";
import { researchTarget, requireResearchPlacement } from "./autoresearch-target.ts";
import { readResearch, researchList } from "./autoresearch-reader.ts";
import { applyLimits } from "./autoresearch-limits.ts";

import { readState, researchStep, saveStep, type ResearchState } from "./autoresearch-state.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { putTemplate, researchTemplates, removeTemplate } from "../store/autoresearch-templates.ts";
import { restoreAssets } from "./autoresearch-assets.ts";
import { startFleet } from "./autoresearch-fleet.ts";
import { researchPlanner } from "./autoresearch-planner.ts";
import { controlScenario } from "./autoresearch-scenario.ts";
import { prepareResearch, readConfig, requireValidated, validateResearch } from "./autoresearch-settings.ts";

import type { GatewayCore } from "./core.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";

const uuid = Schema.is(Schema.String.check(Schema.isUUID()));

const template = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String.check(Schema.isMaxLength(120)),
      config: researchConfig,
    }),
  ),
);

const suggestion = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ hypothesis: Schema.String.check(Schema.isMaxLength(1000)) })),
);

function readHypothesis(json: string) {
  try {
    const value = suggestion(json).hypothesis.trim();

    if (value && !value.includes("\0")) return value;
  } catch {
    // Do not expose decoder errors or request bodies.
  }

  throw new InvalidError("Enter a hypothesis of up to 1,000 characters.");
}

async function templates(core: GatewayCore, action: string, id: string, json: string) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  await requireThreadModule(core);

  if (action === "templates") return actions.run(researchTemplates(userId));

  if (action === "removeTemplate") {
    await actions.run(removeTemplate(userId, id));

    return {};
  }

  let draft;

  try {
    draft = template(json);
  } catch {
    throw new InvalidError("Check the settings and use a template name of up to 120 characters.");
  }

  const name = draft.name.trim();

  if (!name || Buffer.byteLength(json) > 64 * 1024)
    throw new InvalidError("Name the template and keep the settings under 64 KB.");

  if (!(await actions.run(putTemplate(userId, { id, name, config: draft.config }))))
    throw new InvalidError("Remove a template before saving another. You can keep up to 50.");

  return {};
}

function replay(state: ResearchState, config: ResearchConfig) {
  if (JSON.stringify(state.run.config) !== JSON.stringify(config))
    throw new InvalidError("This request already started a different run. Refresh the list.");

  return state.run;
}

async function start(core: GatewayCore, id: string, config: ResearchConfig) {
  const { actions, options } = core[coreState];
  const existing = await actions.run(getResearch(options.userId, id));

  if (existing) return replay(readState(existing.stateJson), config);

  const checkDeleted = async () => {
    if (await actions.run(researchDeleted(options.userId, id)))
      throw new InvalidError("This research run was deleted. Start a new run.");
  };

  await checkDeleted();
  requireValidated(config);
  const prepared = await prepareResearch(core, id, config);
  const { cache } = prepared;
  const state = config.fleet ? await startFleet(core, prepared.state) : prepared.state;
  const { projectId } = config;

  const inserted = await actions.transaction(async () => {
    await requireThreadModule(core);
    await requireResearchPlacement(core, state);
    await checkDeleted();

    return actions.run(
      insertResearch(options.userId, {
        id,
        projectId,
        revision: 0,
        status: state.run.status,
        stateJson: JSON.stringify(state),
        cache,
      }),
    );
  });

  if (!inserted) return replay((await researchStep(core, id)).state, config);

  return state.run;
}

async function operate(core: GatewayCore, { action, runId, configJson }: ui.AutoresearchRequest) {
  const { actions } = core[coreState];

  if (action === "list" || action === "history") return researchList(core, action, configJson);

  if (action === "validate") return withResearchFiles(core, () => validateResearch(core, readConfig(configJson)));

  if (action === "templates") return templates(core, action, runId, configJson);

  if (!uuid(runId)) throw new InvalidError("Choose a research run.");

  if (action === "plan" || action === "proposal") return researchPlanner(core, action, runId, configJson);

  if (action === "saveTemplate" || action === "removeTemplate") return templates(core, action, runId, configJson);

  if (action === "restore") {
    await requireThreadModule(core);

    return withResearchFiles(core, () => restoreAssets(core, runId, configJson));
  }

  if (action === "start")
    return withResearchFiles(core, () => start(core, runId.toLowerCase(), readConfig(configJson)));

  if (action === "delete") return deleteResearch(core, runId);

  if (["get", "mark", "details", "sync", "export"].includes(action))
    return readResearch(core, runId, action, configJson);

  const hypothesis = action === "enqueue" ? readHypothesis(configJson) : undefined;
  const { state: current } = await researchStep(core, runId);

  if (current.run.config.scenarioPath) return controlScenario(core, current.run.id, action, hypothesis);

  if (hypothesis)
    return actions.transaction(async () => {
      await requireThreadModule(core);
      const { row, state } = await researchStep(core, runId);
      const { run } = state;
      const queue = run.queuedHypotheses ?? [];

      if ((run.status !== "running" && run.status !== "paused") || run.phase === "report")
        throw new InvalidError("This run is no longer taking hypotheses.");

      if (queue.length >= 32)
        throw new InvalidError("Wait for the researcher to use a queued hypothesis before adding another.");
      await saveStep(core, row, { ...state, run: { ...run, queuedHypotheses: [...queue, hypothesis] } });

      return {};
    });

  const status = Match.value(action).pipe(
    Match.when("pause", () => "paused" as const),
    Match.when("resume", () => "running" as const),
    Match.when("stop", () => "stopped" as const),
    Match.orElse(() => {
      throw new InvalidError("Choose a research action.");
    }),
  );

  return actions.transaction(async () => {
    const { row, state } = await researchStep(core, runId, status === "running");
    const { run } = state;

    if (status === run.status) return run;

    if (run.status !== "paused" && run.status !== "running")
      throw new InvalidError("This research run has ended. Start another run.");

    const next: ResearchState = { ...state, run: { ...run, status } };
    const checked = status === "running" ? applyLimits(next, Date.now()) : next;

    if (checked.run.status === "running") {
      await requireThreadModule(core);
      await researchTarget(core, run.config, state);
      await requireResearchPlacement(core, state);
    }

    return saveStep(core, row, checked);
  });
}

export async function autoresearch(core: GatewayCore, request: ui.AutoresearchRequest) {
  const result = await operate(core, request);

  return create(ui.AutoresearchResponseSchema, { dataJson: JSON.stringify(result) });
}
