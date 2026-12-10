import { isAbsolute } from "node:path";
import { isJsonArray, type JsonObject, type JsonValue } from "@canopy/domain";
import { jsonObject, jsonString } from "../providers/json.ts";

const HOME_VARIABLES = new Map([
  ["claudeAgent", "CLAUDE_CONFIG_DIR"],
  ["codex", "CODEX_HOME"],
]);

/** The sole literal environment value that can cross this boundary is an explicitly public login directory. */
export function t3LoginDirectory(driver: string, raw: JsonValue) {
  const entry = jsonObject(raw);
  const name = HOME_VARIABLES.get(driver);

  if (!name || entry?.["name"] !== name || entry["sensitive"] !== false || entry["valueRedacted"] || entry["secret"])
    return "";
  const value = jsonString(entry["value"]).trim();

  return (value === "~" || /^~[/\\]/.test(value) || isAbsolute(value)) &&
    value.length <= 1024 &&
    !/[\0\n\r]/.test(value)
    ? value
    : "";
}

/** Generic CLI masking treats everything under 'environment' as secret. A public directory remains a path;
 * the usual token/URL and exact matching of secrets from every other location still applies. */
export function t3MaskingSource(raw: JsonValue): JsonValue {
  const source = jsonObject(raw);
  const definitions = jsonObject(source?.["providerInstances"]);

  if (!source || !definitions) return raw;
  const instances = { ...definitions };

  for (const [id, value] of Object.entries(definitions)) {
    const instance = jsonObject(value);
    const environment = instance?.["environment"];

    if (!instance || !isJsonArray(environment)) continue;
    const driver = jsonString(instance["driver"]);
    instances[id] = {
      ...instance,
      environment: environment.map((v) => (t3LoginDirectory(driver, v) ? { ...jsonObject(v), value: "" } : v)),
    };
  }

  return { ...source, providerInstances: instances } satisfies JsonObject;
}
