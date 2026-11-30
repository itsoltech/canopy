import { createHash } from "node:crypto";
import { clone, create } from "@bufbuild/protobuf";
import { PermissionMode, Provider, ui, type ImportLibraryItem, type ProfileModels } from "@canopy/contracts";
import { HARNESS_NAMES, providerOf } from "@canopy/domain/harnesses";
import { parseT3Setting, type T3Preference, type T3Setting } from "@canopy/domain/t3-settings";
import { modelProblem } from "../store/models.ts";
import type { SqlClient } from "effect/sql";
import { MODE_LABELS, type LibraryContext } from "./library.ts";
import { previewWorktree, worktreeLabel } from "./t3-worktree-settings.ts";
import type { WorktreeScopeRow } from "../store/worktrees.ts";
import { pathKey, pathStyle } from "../store/paths.ts";

/** A worker's imported instance cannot collide with the native account or another source computer's account. */
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export const t3InstanceId = (workerId: string, rootId: string, sourceId: string) =>
  `t3-${sourceId.toLowerCase().slice(0, 32)}-${hash(JSON.stringify([workerId, rootId, sourceId])).slice(0, 20)}`;

export const t3Workspaces = (sql: SqlClient.SqlClient, owner: string, worker: string) =>
  sql<{ root_path: string; project_id: string }>`SELECT pw.root_path,p.id AS project_id FROM project_workspaces pw
    JOIN projects p ON p.id=pw.project_id WHERE p.owner_user_id=${owner}::uuid AND pw.worker_id=${worker}::uuid
    AND pw.archived_at IS NULL AND p.archived_at IS NULL AND p.kind<>'scratch'`;

export function projectFor(rows: readonly { root_path: string; project_id: string }[], os: string, directory: string) {
  const style = pathStyle(os, directory);
  const key = pathKey(directory, style, os);
  const projects = new Set(rows.flatMap((r) => (pathKey(r.root_path, style, os) === key ? [r.project_id] : [])));

  return projects.size === 1 ? [...projects][0] : undefined;
}

export interface T3LibraryContext {
  worker: ui.Worker;
  profiles: readonly ProfileModels[];
  settings: ui.GetSettingsResponse;
  accounts: readonly {
    id: string;
    root_id: string;
    instance: string;
    harness: string;
    original: boolean;
    missing: boolean;
  }[];
  worktrees: readonly WorktreeScopeRow[];
  workspaces: readonly { root_path: string; project_id: string }[];
}

export function instanceFor(workerId: string, rootId: string, setting: T3Setting) {
  return "instance" in setting && setting.instance ? t3InstanceId(workerId, rootId, setting.instance) : "native";
}

export function t3ModelProblem(profiles: readonly ProfileModels[], setting: T3Preference, profile: string) {
  if (setting.type !== "model" && setting.type !== "generation") return undefined;
  const provider = providerOf(setting.harness);
  const catalog = profiles.find((p) => p.provider === provider && (p.profileId || "native") === profile);

  return modelProblem(catalog, provider, profile, setting.model, setting.effort);
}

export const permission = {
  ask: PermissionMode.ASK,
  accept_edits: PermissionMode.ACCEPT_EDITS,
};

export function currentPreference(
  setting: T3Preference,
  defaults: ui.ThreadDefaults,
  generation: ui.TextGenerationSettings,
) {
  switch (setting.type) {
    case "model":
      return JSON.stringify([
        defaults.provider,
        defaults.providerProfileId,
        defaults.useLastAgent ?? null,
        defaults.models.find((m) => m.provider === providerOf(setting.harness))?.model ?? "",
      ]);
    case "permission":
      return String(defaults.permissionMode);
    case "title":
      return generation.threadTitleInstructions;
    case "generation":
      return JSON.stringify([generation.provider, generation.profileId, generation.model, generation.effort]);
  }
}

export function preferenceLabel(
  setting: T3Preference,
  defaults: ui.ThreadDefaults,
  generation: ui.TextGenerationSettings,
) {
  if (setting.type === "title") return generation.threadTitleInstructions;

  if (setting.type === "permission") return MODE_LABELS.get(defaults.permissionMode) ?? "";

  if (setting.type === "generation")
    return [
      generation.provider && Provider[generation.provider],
      generation.profileId,
      generation.model,
      generation.effort,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    [
      defaults.useLastAgent ? "Last used agent" : defaults.provider && Provider[defaults.provider],
      defaults.providerProfileId,
      defaults.models.find((m) => m.provider === providerOf(setting.harness))?.model,
    ]
      .filter(Boolean)
      .join(" · ") || (defaults.useLastAgent === false ? "Any available agent" : "")
  );
}

export function changePreference(
  setting: T3Preference,
  profile: string,
  defaults: ui.ThreadDefaults,
  generation: ui.TextGenerationSettings,
) {
  if (setting.type === "permission") defaults.permissionMode = permission[setting.mode];
  else if (setting.type === "title") generation.threadTitleInstructions = setting.instructions;
  else if (setting.type === "generation") {
    generation.provider = providerOf(setting.harness);
    generation.profileId = profile;
    generation.model = setting.model;
    generation.effort = setting.effort;
  } else {
    defaults.provider = providerOf(setting.harness);
    defaults.providerProfileId = profile;
    defaults.useLastAgent = false;
    defaults.models = [
      ...defaults.models.filter((m) => m.provider !== defaults.provider),
      create(ui.ProviderModelSchema, { provider: defaults.provider, model: setting.model }),
    ];
  }
}

export const t3Replace = (current: string, projectId: string) =>
  `replace-${hash(JSON.stringify([projectId, current]))}`;

/** The preview uses the same scoped defaults and source-instance identity as application. */
export function t3Candidate(item: ImportLibraryItem, context: LibraryContext): ui.ImportLibraryCandidate {
  const scope = context.t3;
  const setting = parseT3Setting(item.value);
  const base = { key: item.sourceKey, agentCli: "t3", kind: "setting", name: item.name, warnings: [...item.warnings] };
  const skip = (reason: string) => create(ui.ImportLibraryCandidateSchema, { ...base, status: "unavailable", reason });

  if (item.reason || !setting || !scope) return skip(item.reason || "This setting has no matching value in Canopy.");
  const profile = instanceFor(scope.worker.id, item.rootId, setting);

  const live = context.live.find(
    (row) =>
      row.agent_cli === "t3" &&
      row.root_id === item.rootId &&
      row.source_key === item.sourceKey &&
      row.digest === item.digest,
  );

  if (live && (setting.type !== "account" || scope.accounts.some((r) => r.id === live.id && r.original)))
    return create(ui.ImportLibraryCandidateSchema, { ...base, status: "imported" });

  const instance =
    "harness" in setting &&
    scope.worker.providerInstances.find((p) => p.harness === providerOf(setting.harness) && p.id === profile);

  if (setting.type === "account") {
    if (instance) return skip("An instance with this ID already exists. Review the account in Providers.");

    return create(ui.ImportLibraryCandidateSchema, {
      ...base,
      status: "new",
      proposed: `${HARNESS_NAMES[setting.harness]} · ${setting.enabled ? scope.worker.name : "Disabled"}`,
    });
  }

  if (
    "instance" in setting &&
    setting.instance &&
    instance &&
    !scope.accounts.some(
      (r) =>
        r.root_id === item.rootId && r.instance === setting.instance && r.harness === setting.harness && r.original,
    )
  )
    return skip("The imported provider account was replaced. Review this selection in Providers.");

  if ("instance" in setting && setting.instance && instance && !instance.enabled)
    return skip("Enable the imported account on this computer to use its model.");
  const projectId = setting.directory ? projectFor(scope.workspaces, scope.worker.os, setting.directory) : "";

  if (projectId === undefined) return skip("Add the matching project on this computer to import its settings.");

  if (setting.type === "worktree") {
    const current = previewWorktree(setting, scope.worktrees, projectId);

    return create(ui.ImportLibraryCandidateSchema, {
      ...base,
      current: current ? worktreeLabel(setting, current) : "Inherited",
      proposed: worktreeLabel(setting, setting.value),
      status: current === setting.value ? "same" : current ? "conflict" : "new",
      actions: current && current !== setting.value ? [t3Replace(current, projectId)] : [],
      warnings: [...base.warnings, `Applies on ${scope.worker.name}.`],
    });
  }

  const problem = t3ModelProblem(scope.profiles, setting, profile);

  if (problem) return skip(problem);

  const stored = projectId
    ? scope.settings.projects.find((p) => p.projectId === projectId)?.threadDefaults
    : scope.settings.user?.threadDefaults;

  const defaults = stored ? clone(ui.ThreadDefaultsSchema, stored) : create(ui.ThreadDefaultsSchema);
  const storedGeneration = scope.settings.user?.textGeneration;

  const generation = storedGeneration
    ? clone(ui.TextGenerationSettingsSchema, storedGeneration)
    : create(ui.TextGenerationSettingsSchema);

  if (!projectId) base.warnings.push("Applies to your Canopy account.");
  const before = currentPreference(setting, defaults, generation);
  const current = preferenceLabel(setting, defaults, generation);
  changePreference(setting, profile, defaults, generation);

  const proposed =
    setting.type === "model" || setting.type === "generation"
      ? [HARNESS_NAMES[setting.harness], setting.instance || "Device login", setting.model, setting.effort]
          .filter(Boolean)
          .join(" · ")
      : preferenceLabel(setting, defaults, generation);

  const same = before === currentPreference(setting, defaults, generation);

  if ("instance" in setting && setting.instance && !instance)
    base.warnings.push(`Also select the provider account for ${setting.instance}.`);

  return create(ui.ImportLibraryCandidateSchema, {
    ...base,
    current: current || "Default",
    proposed,
    status: same ? "same" : current ? "conflict" : "new",
    actions: current && !same ? [t3Replace(before, projectId)] : [],
  });
}
