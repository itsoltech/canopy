import { acpAgentBrand } from "@canopy/domain/acp-agents";
import { jsonObject, jsonString } from "../providers/json.ts";
import { readConfig } from "./library-scan.ts";
import type { ImportRootPath } from "./source-key.ts";

/** T3 uses the driver name as its built-in instance id. A configured instance can have a different name. */
const agents = new Map([
  ["claudeAgent", "claude"],
  ["codex", "codex"],
  ["grok", "grok"],
  ["antigravity", "antigravity"],
  ["opencode", "opencode"],
  ["pi", "pi"],
  ["fx", "vercel-fx"],
  ["kiro", "kiro"],
]);

export function t3Agent(driver: string) {
  return agents.get(driver) ?? "";
}

export function t3ProviderAgents(root: ImportRootPath) {
  const settings = readConfig(root, "settings.json");
  const instances = jsonObject(settings?.["providerInstances"]);
  const resolved = new Map<string, { driver: string; agent: string }>();

  for (const [id, config] of Object.entries(instances ?? {})) {
    const definition = jsonObject(config);
    const driver = jsonString(definition?.["driver"]);
    const options = jsonObject(definition?.["config"]);
    const registry = jsonString(options?.["agentId"]);
    const registrySource = options?.["source"] ?? "registry";

    const agent =
      driver === "acpRegistry" && registrySource === "registry" && acpAgentBrand(registry) ? registry : t3Agent(driver);

    resolved.set(id, { driver, agent });
  }

  return (instance: string, driver: string) => {
    const configured = resolved.get(instance);

    if (driver && driver !== configured?.driver) return t3Agent(driver);

    return configured?.agent ?? t3Agent(instance);
  };
}

export function t3ModelId(model: string) {
  return /^[a-z\d][a-z\d._@:/+[\]-]{0,199}$/i.test(model) ? model : "";
}
