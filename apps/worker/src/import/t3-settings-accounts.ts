import { isJsonArray, type JsonObject } from "@canopy/domain";
import { validT3Setting, type T3Account, type T3Setting } from "@canopy/domain/t3-settings";
import { providerConfigurationPath } from "../providers/claude/configuration-homes.ts";
import { jsonObject, jsonString } from "../providers/json.ts";
import { t3LoginDirectory } from "./t3-environment.ts";
import { t3Agent, t3ModelId } from "./t3-provider.ts";

export interface T3Fact {
  key: string;
  name: string;
  setting?: T3Setting;
  reason?: string;
  warnings?: string[];
}

/** Current instance envelopes supersede legacy driver configuration. */
export function t3ProviderDefinitions(settings: JsonObject): Map<string, JsonObject> {
  const definitions = new Map<string, JsonObject>();

  for (const [driver, config] of Object.entries(jsonObject(settings["providers"]) ?? {}))
    definitions.set(driver, { driver, config });

  for (const [id, source] of Object.entries(jsonObject(settings["providerInstances"]) ?? {}))
    definitions.set(id, jsonObject(source) ?? {});

  return definitions;
}

const list = (value: JsonObject[string] | undefined) => (isJsonArray(value) ? value : []);
const models = (values: readonly string[]) => [...new Set(values.filter((v) => t3ModelId(v)))];

export function accountFacts(settings: JsonObject): Map<string, T3Fact> {
  const definitions = t3ProviderDefinitions(settings);
  const preferences = jsonObject(settings["providerModelPreferences"]) ?? {};
  const favorites = new Map<string, string[]>();

  for (const value of list(settings["favorites"])) {
    const row = jsonObject(value);
    const id = jsonString(row?.["provider"]);
    const selected = favorites.get(id) ?? [];
    selected.push(jsonString(row?.["model"]));
    favorites.set(id, selected);
  }

  return new Map(
    [...new Set([...definitions.keys(), ...favorites.keys(), ...Object.keys(preferences)])].map((id) => {
      const source = definitions.get(id) ?? { driver: id };

      return [id, accountFact(id, source, favorites.get(id) ?? [], jsonObject(preferences[id]) ?? {})];
    }),
  );
}

function accountFact(id: string, source: JsonObject, favorites: string[], preferences: JsonObject): T3Fact {
  const config = jsonObject(source["config"]) ?? {};
  const driver = jsonString(source["driver"]);
  const harness = t3Agent(driver);
  const label = jsonString(source["displayName"]) || id;
  const fact = { key: `providerInstances/${id}`, name: `Provider account · ${label}` };
  const skipped = (reason: string): T3Fact => ({ ...fact, reason });

  if (harness !== "claude" && harness !== "codex" && harness !== "grok" && harness !== "antigravity")
    return skipped("Configure this driver in Settings → Providers.");

  if (config["setupMode"] === "managed")
    return skipped("This account uses T3 managed sign-in. Connect the account in Settings → Providers.");

  if (
    harness === "antigravity" &&
    ((config["authMethod"] && config["authMethod"] !== "oauth-personal") ||
      config["apiKey"] ||
      config["gcpProject"] ||
      config["gcpLocation"])
  )
    return skipped("This Antigravity account needs a key or Google Cloud configuration. Connect it in Providers.");

  if (source["usageAccess"] === "denied")
    return skipped("This account denies access to local usage and sign-in information.");

  let environmentHome = "";

  for (const raw of list(source["environment"])) {
    environmentHome = t3LoginDirectory(driver, raw);

    if (!environmentHome)
      return skipped("This provider uses an environment or secret configuration. Set up its connection in Providers.");
  }

  let home =
    (harness === "codex" && jsonString(config["shadowHomePath"])) || jsonString(config["homePath"]) || environmentHome;

  if (home) {
    if (harness !== "claude" && harness !== "codex") return skipped("Canopy uses the device login for this provider.");

    try {
      home = providerConfigurationPath(home);
    } catch {
      return skipped("Choose an absolute login directory in Providers.");
    }
  }

  const custom = list(config["customModels"]);
  const rawIds = custom.map((v) => jsonString(v) || jsonString(jsonObject(v)?.["slug"]));
  const color = jsonString(source["accentColor"]);

  const enabled =
    source["enabled"] !== false &&
    config["enabled"] !== false &&
    (source["enabled"] === true || config["enabled"] === true || harness === "claude" || harness === "codex");

  const account: T3Account = {
    type: "account",
    instance: id,
    harness,
    label,
    enabled,
    home,
    accent: /^#[0-9a-f]{6}$/i.test(color) ? color : "",
    favorites: models(favorites),
    hidden: models(list(preferences["hiddenModels"]).map(jsonString)),
    custom: models(rawIds),
  };

  if (!validT3Setting(account)) return skipped("This account exceeds Canopy's name or model limits.");

  const warnings = [];

  if (color && !account.accent) warnings.push("The T3 accent color has no matching value in Canopy.");

  if ([...favorites, ...list(preferences["hiddenModels"]).map(jsonString), ...rawIds].some((v) => !t3ModelId(v)))
    warnings.push("Unsupported model IDs stay in T3.");

  if (home) warnings.push(`Login directory on this computer: ${home}`);

  if (custom.some((v) => jsonObject(v)) || list(preferences["modelOrder"]).length)
    warnings.push("Custom model names, capabilities and picker order stay in T3.");

  if (account.favorites.length || account.hidden.length || account.custom.length)
    warnings.push(
      `${account.favorites.length} favorite, ${account.hidden.length} hidden and ${account.custom.length} custom models.`,
    );

  if (
    config["launchArgs"] ||
    config["binaryPath"] ||
    Object.keys(config).some(
      (key) => !["enabled", "homePath", "shadowHomePath", "setupMode", "customModels"].includes(key),
    )
  )
    warnings.push("Canopy uses its own CLI, launch arguments and runtime settings.");

  return { ...fact, setting: account, warnings };
}
