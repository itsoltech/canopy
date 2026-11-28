import type { JsonValue } from "@bufbuild/protobuf";
import { PermissionModeSchema, Provider } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { isJsonObject } from "@canopy/domain/json";
import type { Fields } from "./persistence.ts";
import type { SettingsJson } from "./settings.ts";

const PROVIDER = "threadDefaults.provider";
const SELECTION = [PROVIDER, "threadDefaults.providerProfileId", "threadDefaults.useLastAgent"];
const MODELS = "threadDefaults.models";
const PERMISSION = "threadDefaults.permissionMode";
const isAcp = (value: JsonValue | undefined) => value === "PROVIDER_ACP" || value === Provider.ACP;
const isAcpModel = (model: JsonValue) => isJsonObject(model) && isAcp(model["provider"]);

function unsupportedAcpPermission(value: JsonValue | undefined) {
  const mode = PermissionModeSchema.values.find((m) => m.name === value || m.number === value);

  return mode && !supportsThreadPermission(Provider.ACP, mode.number);
}

/** A local ACP choice masks the last shared provider. Other homes keep their own selection. */
export function publishAgentDefaults(values: SettingsJson, shared: Fields) {
  const next = { ...values };

  if (isAcp(values[PROVIDER])) {
    for (const key of SELECTION) {
      const field = shared[key];

      if (field && !isAcp(shared[PROVIDER]?.value)) next[key] = field.value;
      else delete next[key];
    }

    const permission = shared[PERMISSION];

    if (permission && unsupportedAcpPermission(permission.value)) next[PERMISSION] = permission.value;
  }

  const models = next[MODELS];

  if (Array.isArray(models)) next[MODELS] = models.filter((model) => !isAcpModel(model));

  return next;
}

/** Apply shared leaves alongside the receiving home's ACP selection and models, including on a reset. */
export function receiveAgentDefaults(values: SettingsJson, stored: SettingsJson) {
  const next = { ...values };
  const defaults = stored["threadDefaults"];
  const local = isJsonObject(defaults) ? defaults : {};

  if (isAcp(local["provider"]) || isAcp(values[PROVIDER])) {
    for (const key of SELECTION) delete next[key];
  }

  if (isAcp(local["provider"]) && unsupportedAcpPermission(values[PERMISSION])) delete next[PERMISSION];
  const models = next[MODELS];
  const localModels = local["models"];

  if (models === null || Array.isArray(models)) {
    const retained = Array.isArray(localModels) ? localModels.filter(isAcpModel) : [];

    if (retained.length || models) next[MODELS] = [...(models ?? []).filter((m) => !isAcpModel(m)), ...retained];
  }

  return next;
}

/** Ignore foreign ACP selectors before the per-field merge could pair a slug with a different harness. */
export function sharedAgentFields(kind: string, fields: Fields): Fields {
  if (kind !== "settings" && kind !== "project_settings") return fields;
  const result = { ...fields };

  if (isAcp(fields[PROVIDER]?.value)) for (const key of SELECTION) delete result[key];
  const models = fields[MODELS];

  if (models && Array.isArray(models.value) && models.value.some(isAcpModel))
    result[MODELS] = { ...models, value: models.value.filter((m) => !isAcpModel(m)) };

  return result;
}
