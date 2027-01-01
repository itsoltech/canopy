import { fromJson } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { isJsonObject } from "./json.ts";
import { storedBotProjectScope } from "./project-scope.ts";
import type { BotRow } from "./types.ts";

export function botConfiguration(row: Pick<BotRow, "configuration">) {
  const value = row.configuration;

  if (!isJsonObject(value)) return fromJson(bots.BotConfigurationSchema, value);
  const { projectScope: _scope, project_scope: _legacyScope, ...rest } = value;
  const configuration = fromJson(bots.BotConfigurationSchema, rest);
  configuration.projectScope = storedBotProjectScope(value);

  return configuration;
}
