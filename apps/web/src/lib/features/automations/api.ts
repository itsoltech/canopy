import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

const path = "/api/automations";

export async function listAutomations(): Promise<ui.Automation[]> {
  const response = await requestJson("GET", path);

  return decode(ui.ListAutomationsResponseSchema, response).automations;
}

export async function saveAutomation(
  input: MessageInitShape<typeof ui.SaveAutomationRequestSchema>,
): Promise<ui.Automation> {
  const schema = ui.SaveAutomationRequestSchema;
  const response = await requestJson("PUT", path, encode(schema, create(schema, input)));

  return decode(ui.AutomationSchema, response);
}

export async function deleteAutomation(id: string, revision: number): Promise<void> {
  const schema = ui.DeleteAutomationRequestSchema;
  await requestJson("DELETE", path, encode(schema, create(schema, { id, revision })));
}

export async function runAutomation(id: string, revision: number): Promise<ui.Automation> {
  const schema = ui.RunAutomationRequestSchema;
  const response = await requestJson("POST", `${path}/run`, encode(schema, create(schema, { id, revision })));

  return decode(ui.AutomationSchema, response);
}

export async function listAutomationScenarios(automationId: string): Promise<ui.AutomationScenarios> {
  const query = new URLSearchParams({ automationId });
  const response = await requestJson("GET", `${path}/scenarios?${query}`);

  return decode(ui.AutomationScenariosSchema, response);
}

export async function saveAutomationScenarios(
  input: MessageInitShape<typeof ui.SaveAutomationScenariosRequestSchema>,
): Promise<ui.AutomationScenarios> {
  const schema = ui.SaveAutomationScenariosRequestSchema;
  const response = await requestJson("PUT", `${path}/scenarios`, encode(schema, create(schema, input)));

  return decode(ui.AutomationScenariosSchema, response);
}

export async function listAutomationSamples(triggerJson: string): Promise<string[]> {
  const schema = ui.ListAutomationSamplesRequestSchema;
  const response = await requestJson("POST", `${path}/samples`, encode(schema, create(schema, { triggerJson })));

  return decode(ui.ListAutomationSamplesResponseSchema, response).eventsJson;
}
