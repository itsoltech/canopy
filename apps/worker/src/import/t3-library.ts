import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { isJsonArray, type JsonObject } from "@canopy/domain";
import { validT3Setting, type T3Preference } from "@canopy/domain/t3-settings";
import { providerConfigurationPath } from "../providers/claude/configuration-homes.ts";
import { jsonObject, jsonString } from "../providers/json.ts";
import { itemMaker, readConfig, sha256, type LibraryItemInit } from "./library-scan.ts";
import { maskText, type Masker } from "./masking.ts";
import { parseLine } from "./read.ts";
import type { ImportRootPath } from "./source-key.ts";
import { openT3, t3Stores } from "./t3-database.ts";
import { t3Project, t3ProjectRows } from "./t3-projects.ts";
import { t3Agent, t3ModelId } from "./t3-provider.ts";
import { accountFacts, type T3Fact } from "./t3-settings-accounts.ts";

type Accounts = ReadonlyMap<string, T3Fact>;

const modes = new Map<string, "ask" | "accept_edits">([
  ["approval-required", "ask"],
  ["auto-accept-edits", "accept_edits"],
]);

function modelChoice(source: JsonObject, key: string, accounts: Accounts, directory: string): T3Fact {
  const generation = key === "textGenerationModelSelection";
  const name = generation ? "Text generation model" : "Default agent and model";
  const choice = jsonObject(source[key]);
  const id = jsonString(choice?.["instanceId"] ?? choice?.["provider"]);

  if (generation && Object.hasOwn(jsonObject(source["textGenerators"]) ?? {}, id))
    return {
      key,
      name,
      reason: "This selection uses a T3 text generation endpoint. Configure its connection in Canopy.",
    };
  const account = accounts.get(id);
  const projectAccounts = jsonObject(source["providerInstances"]);

  if (directory && jsonObject(projectAccounts?.[id])?.["enabled"] === false)
    return { key, name, reason: "This provider account is disabled for this T3 project." };
  const instance = account?.setting;
  const harness = instance?.type === "account" ? instance.harness : t3Agent(id);
  const model = t3ModelId(jsonString(choice?.["model"]));
  const options = choice?.["options"];

  const values = isJsonArray(options)
    ? Object.fromEntries(
        options.flatMap((v) => {
          const pair = jsonObject(v);

          return pair ? [[jsonString(pair["id"]), pair["value"]]] : [];
        }),
      )
    : (jsonObject(options) ?? {});

  if (
    (account && (instance?.type !== "account" || !instance.enabled)) ||
    !model ||
    (harness !== "claude" && harness !== "codex" && harness !== "grok" && harness !== "antigravity") ||
    (generation && (directory || harness === "antigravity"))
  )
    return { key, name, reason: "This provider or model selection has no matching default in Canopy." };
  const effortKey = harness === "claude" ? "effort" : "reasoningEffort";
  const rawEffort = jsonString(values[effortKey]);
  const effort = generation && /^[a-z][a-z0-9_-]{0,39}$/.test(rawEffort) ? rawEffort : "";

  const setting: T3Preference = {
    type: generation ? "generation" : "model",
    directory,
    harness,
    instance: account ? id : "",
    model,
    effort,
  };

  const warnings = Object.keys(values).some((k) => !(k === effortKey && effort))
    ? ["Additional model options stay in T3."]
    : [];

  return { key, name, setting, warnings };
}

const GLOBAL_KEYS = new Set([
  "favorites",
  "providerModelPreferences",
  "providers",
  "providerInstances",
  "projectSettingsOverrides",
  "projectSettingsFolded",
]);

function* preferenceFacts(settings: JsonObject, accounts: Accounts, directory: string): Generator<T3Fact> {
  const other: string[] = [];

  for (const [key, value] of Object.entries(settings)) {
    if (
      value === null ||
      value === "" ||
      (isJsonArray(value) && !value.length) ||
      (jsonObject(value) && !Object.keys(jsonObject(value) ?? {}).length)
    )
      continue;

    if (key === "defaultModelSelection" || key === "textGenerationModelSelection")
      yield modelChoice(settings, key, accounts, directory);
    else if (key === "defaultRuntimeMode") {
      const mode = modes.get(jsonString(value));
      yield {
        key,
        name: "Permissions of new threads",
        ...(mode
          ? { setting: { type: "permission", directory, mode } }
          : { reason: "Canopy skips Full access and T3 automatic approval review." }),
      };
    } else if (key === "defaultThreadEnvMode" && (value === "local" || value === "worktree")) {
      yield { key, name: "Default workspace", setting: { type: "worktree", field: "defaultMode", directory, value } };
    } else if (key === "newWorktreesStartFromOrigin" && (value === true || value === false)) {
      yield {
        key,
        name: "Start worktrees from remote",
        setting: { type: "worktree", field: "startFromRemote", directory, value: String(value) },
      };
    } else if (
      key === "branchNamePrefix" &&
      /^[a-z0-9][a-z0-9._-]{0,39}$/i.test(jsonString(value)) &&
      !jsonString(value).includes("..") &&
      !/\.(?:lock)?$/.test(jsonString(value))
    ) {
      yield {
        key,
        name: "Worktree branch prefix",
        setting: { type: "worktree", field: "branchPrefix", directory, value: jsonString(value) },
      };
    } else if (key === "worktreesDirectory" && !directory) {
      let path = "";

      try {
        path = providerConfigurationPath(jsonString(value));
      } catch {
        /* Invalid T3 directories have no destination. */
      }

      yield {
        key,
        name: "Worktree location",
        ...(path && dirname(path) !== path
          ? { setting: { type: "worktree", field: "location", directory, value: path } }
          : { reason: "Choose an absolute worktree directory." }),
      };
    } else if (key === "threadTitleInstructions" && !directory) {
      const instructions = jsonString(value);
      yield {
        key,
        name: "Thread title instructions",
        ...(instructions && instructions.length <= 4000
          ? { setting: { type: "title", directory, instructions } }
          : { reason: "Canopy accepts up to 4,000 characters for thread title instructions." }),
      };
    } else if (directory || !GLOBAL_KEYS.has(key))
      other.push(/^[a-zA-Z][a-zA-Z0-9]{0,79}$/.test(key) ? key : "unknown field");
  }

  if (other.length)
    yield { key: "other", name: "Other T3 settings", reason: `These settings stay in T3: ${other.join(", ")}.` };
}

function* projectFacts(
  root: ImportRootPath,
  settings: JsonObject,
  accounts: Accounts,
  masker: Masker,
): Generator<T3Fact> {
  const seen = new Set<string>();
  const deadline = Date.now() + 10_000;
  let bytes = 0;
  let scanned = 0;
  let partial = false;

  const overrides = jsonObject(settings["projectSettingsOverrides"]) ?? {};

  for (const store of t3Stores) {
    try {
      using source = openT3(root.path, store);

      if (!source) continue;
      const staged: T3Fact[] = [];

      for (const row of t3ProjectRows(source)) {
        if (++scanned > 20_000 || Date.now() > deadline || bytes > 3 * 1024 * 1024) {
          partial = true;
          break;
        }

        if (seen.has(row.id)) continue;
        seen.add(row.id);

        if (row.deleted) continue;
        const entry = jsonObject(overrides[row.id]) ?? {};
        const unfold = settings["projectSettingsFolded"] !== true;

        const legacy =
          unfold && row.model && row.model.trim() !== "null" ? (parseLine(row.model) ?? "unreadable") : undefined;

        const fields = {
          ...(legacy && { defaultModelSelection: legacy }),
          ...(unfold && row.envMode && { defaultThreadEnvMode: row.envMode }),
          ...(unfold && row.hasScripts && { defaultProjectScripts: true }),
          ...(unfold && row.hasAutoPull && { defaultAutoPull: true }),
          ...entry,
        };

        if (!Object.keys(fields).length) continue;
        const project = t3Project(row.title, row.path, masker);

        for (const fact of preferenceFacts(fields, accounts, project.directory || "unavailable")) {
          const scoped = {
            ...fact,
            key: `project/${row.id}/${fact.key}`,
            name: `${project.name} · ${fact.name}`,
            ...(!project.available && { reason: "The project directory is unavailable on this computer." }),
          };

          bytes += Buffer.byteLength(JSON.stringify(scoped));
          staged.push(scoped);
        }
      }

      source.check();
      yield* staged;

      if (partial) {
        yield {
          key: "project-limit",
          name: "Additional project settings",
          reason: "The T3 project settings scan reached its limit.",
        };

        return;
      }
    } catch {
      yield {
        key: store,
        name: "Project settings",
        reason: "Canopy could not read the T3 project settings. Close T3 and scan again.",
      };

      return;
    }
  }

  if (Object.keys(overrides).some((id) => !seen.has(id)))
    yield {
      key: "orphan-projects",
      name: "Other project settings",
      reason: "Some overrides refer to projects missing from the source databases.",
    };
}

export function t3Library(root: ImportRootPath, key: Buffer, masker: Masker): LibraryItemInit[] {
  const item = itemMaker(root, key, masker);
  const config = readConfig(root, "settings.json");

  if (!config && lstatSync(join(root.path, "settings.json"), { throwIfNoEntry: false }))
    return [
      item("settings.json#unreadable", {
        kind: "setting",
        name: "T3 settings",
        reason: "Canopy could not read settings.json. Check the file and scan again.",
      }),
    ];
  const settings = config ?? {};
  const accounts = accountFacts(settings);

  for (const [id, fact] of accounts) {
    if (fact.setting && maskText(JSON.stringify(fact.setting), masker) !== JSON.stringify(fact.setting))
      accounts.set(id, {
        key: fact.key,
        name: fact.name,
        reason: "This account contains a masked value. Review the connection in Providers.",
      });
  }

  return [
    ...accounts.values(),
    ...preferenceFacts(settings, accounts, ""),
    ...projectFacts(root, settings, accounts, masker),
  ].map((fact) => {
    const value = fact.setting ? JSON.stringify(fact.setting) : "";

    const reason =
      fact.reason ||
      (fact.setting && (!validT3Setting(fact.setting) || maskText(value, masker) !== value)
        ? "The selection contains a masked or unsupported value. Configure it in Canopy."
        : "");

    const digest = sha256(value);

    return item(`settings.json#${sha256(fact.key)}`, {
      kind: "setting",
      name: fact.name,
      value: reason ? "" : value,
      reason,
      digest,
      ...(fact.warnings && { warnings: fact.warnings }),
    });
  });
}
