import { create } from "@bufbuild/protobuf";
import { ui, type ImportLibraryItem } from "@canopy/contracts";
import { parseT3Setting } from "@canopy/domain/t3-settings";
import { InvalidError } from "../core/core-context.ts";
import type { NewLibraryItem } from "./library-store.ts";
import type { LibraryContext } from "./library.ts";
import { previewWorktree } from "./t3-worktree-settings.ts";
import { currentPreference, projectFor, t3Replace } from "./t3-settings.ts";

/** Carry the exact destination and reviewed change through later retries. */
export function t3Target(item: ImportLibraryItem, context: LibraryContext) {
  const setting = parseT3Setting(item.value);
  const scope = context.t3;

  if (!setting || !scope) throw new InvalidError("Scan the T3 settings again.");

  if (setting.type === "account") return {};
  const projectId = setting.directory ? projectFor(scope.workspaces, scope.worker.os, setting.directory) : "";

  if (projectId === undefined) throw new InvalidError("Add the matching project on this computer.");

  if (setting.type === "worktree")
    return { projectId, expected: t3Replace(previewWorktree(setting, scope.worktrees, projectId), projectId) };

  const defaults = create(
    ui.ThreadDefaultsSchema,
    projectId
      ? scope.settings.projects.find((p) => p.projectId === projectId)?.threadDefaults
      : scope.settings.user?.threadDefaults,
  );

  const generation = create(ui.TextGenerationSettingsSchema, scope.settings.user?.textGeneration);

  return { projectId, expected: t3Replace(currentPreference(setting, defaults, generation), projectId) };
}

export function orderT3Plan(planned: NewLibraryItem[], context: LibraryContext) {
  const accounts = new Set<string>();
  const destinations = new Set<string>();
  const accountRows = new Set<NewLibraryItem>();

  for (const row of planned) {
    const setting = row.agentCli === "t3" ? parseT3Setting(row.value) : undefined;

    if (setting?.type === "account") {
      accounts.add(JSON.stringify([row.rootId, setting.harness, setting.instance]));
      accountRows.add(row);
    }
  }

  for (const row of planned) {
    if (row.kind !== "setting") continue;
    const setting = row.agentCli === "t3" ? parseT3Setting(row.value) : undefined;

    if (setting?.type === "account") continue;
    let destination = setting?.type === "worktree" ? setting.field : (setting?.type ?? row.name);

    if (!setting && row.name === "permissions") destination = "permission";
    const project = row.target?.["projectId"] || "";

    const key = JSON.stringify([
      project,
      destination,
      destination === "model" ? (setting && "harness" in setting ? setting.harness : row.agentCli) : "",
    ]);

    if (destinations.has(key)) throw new InvalidError("Choose one value for each default.");
    destinations.add(key);

    if (setting && "instance" in setting && setting.instance) {
      const known = context.t3?.accounts.some(
        (r) =>
          r.root_id === row.rootId && r.instance === setting.instance && r.harness === setting.harness && r.original,
      );

      if (!known && !accounts.has(JSON.stringify([row.rootId, setting.harness, setting.instance])))
        throw new InvalidError(`Also choose the T3 provider account for ${setting.instance}.`);
    }
  }

  return [...accountRows, ...planned.filter((row) => !accountRows.has(row))];
}
