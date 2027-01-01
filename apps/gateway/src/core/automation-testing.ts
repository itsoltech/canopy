import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { eventJson, scenarioLimit, validateScenario, type Scenario } from "@canopy/domain/automation-testing";
import { decodeTrigger, type Trigger } from "@canopy/domain/automations";
import { Schema } from "effect";
import { readScenarios, saveScenarios } from "../store/automation-scenarios.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { flowSamples } from "./flow-samples.ts";

const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        eventJson: Schema.String,
        expectedPath: Schema.String,
      }),
    ),
  ),
);

function present({ revision, data }: { revision: number; data: string }) {
  return create(ui.AutomationScenariosSchema, {
    revision,
    scenarios: decode(data).map((entry) => create(ui.AutomationScenarioSchema, entry)),
  });
}

export async function listAutomationScenarios(core: GatewayCore, request: ui.ListAutomationScenariosRequest) {
  const { actions, options } = core[coreState];

  return present(await actions.run(readScenarios(options.userId, request.automationId)));
}

function clean(input: Scenario[]) {
  if (input.length > scenarioLimit) throw new InvalidError("Save up to 20 scenarios per workflow.");
  const names = new Set<string>();

  const entries = input.map(({ name, eventJson, expectedPath }) => {
    const entry = { name: name.trim(), eventJson, expectedPath };

    try {
      validateScenario(entry);
    } catch (cause) {
      throw new InvalidError(cause instanceof Error ? cause.message : "Check the scenario data.");
    }

    const key = entry.name.toLowerCase();

    if (names.has(key)) throw new InvalidError("Use a different name for each scenario.");
    names.add(key);

    return entry;
  });

  const data = JSON.stringify(entries);

  if (Buffer.byteLength(data) > 400_000)
    throw new InvalidError("Use less test data or remove a scenario before saving.");

  return data;
}

export async function saveAutomationScenarios(core: GatewayCore, request: ui.SaveAutomationScenariosRequest) {
  const { actions, options } = core[coreState];
  const data = clean(request.scenarios);

  return present(await actions.run(saveScenarios(options.userId, request.automationId, request.revision, data)));
}

export async function listAutomationSamples(
  core: GatewayCore,
  request: ui.ListAutomationSamplesRequest,
  signal: AbortSignal,
) {
  let trigger: Trigger;

  try {
    if (request.triggerJson.length > 4096) throw new InvalidError("Invalid trigger.");
    trigger = decodeTrigger(request.triggerJson);
  } catch {
    throw new InvalidError("Choose a valid trigger to load examples.");
  }

  if (!("projectId" in trigger) || !trigger.projectId)
    throw new InvalidError("Choose a project for this trigger first.");
  const samples = await flowSamples(core, trigger, signal);

  return create(ui.ListAutomationSamplesResponseSchema, {
    eventsJson: samples.map((event) => eventJson(trigger, event)),
  });
}
