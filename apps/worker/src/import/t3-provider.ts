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
  const resolved = new Map(agents);

  for (const [id, config] of Object.entries(instances ?? {})) {
    const driver = jsonString(jsonObject(config)?.["driver"]);
    resolved.set(id, t3Agent(driver));
  }

  return resolved;
}

export function t3ModelId(model: string) {
  return /^[a-z\d][a-z\d._@:/+[\]-]{0,199}$/i.test(model) ? model : "";
}
