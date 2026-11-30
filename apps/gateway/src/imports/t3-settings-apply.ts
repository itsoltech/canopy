import { Schema } from "effect";
import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import { parseT3Setting, type T3Preference } from "@canopy/domain/t3-settings";
import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { coreInstances } from "../core/core-providers.ts";
import { configLock } from "../config-sync/persistence.ts";
import { libraryReceipt, type LibraryRow } from "./library-store.ts";
import {
  currentPreference,
  changePreference,
  instanceFor,
  projectFor,
  t3Replace,
  t3ModelProblem,
  t3Workspaces,
} from "./t3-settings.ts";
import { t3Accounts } from "./t3-account-receipts.ts";
import { saveWorktreePreference } from "./t3-worktree-settings.ts";
import { saveT3Account } from "./t3-account-apply.ts";

/** Remember only fields this choice owns. A later change to another provider's model survives Undo. */
function previous(setting: T3Preference, d: ui.ThreadDefaults, g: ui.TextGenerationSettings) {
  if (setting.type === "title" || setting.type === "generation")
    return toJson(
      ui.TextGenerationSettingsSchema,
      create(
        ui.TextGenerationSettingsSchema,
        setting.type === "title"
          ? { threadTitleInstructions: g.threadTitleInstructions }
          : { provider: g.provider, profileId: g.profileId, model: g.model, effort: g.effort },
      ),
    );

  return toJson(
    ui.ThreadDefaultsSchema,
    create(
      ui.ThreadDefaultsSchema,
      setting.type === "permission"
        ? { permissionMode: d.permissionMode }
        : {
            provider: d.provider,
            providerProfileId: d.providerProfileId,
            useLastAgent: d.useLastAgent,
            models: d.models.filter((m) => m.provider === providerOf(setting.harness)),
          },
    ),
  );
}

const isString = Schema.is(Schema.String);
const decodePrevious = Schema.decodeUnknownSync(Schema.MutableJson);

function restore(setting: T3Preference, d: ui.ThreadDefaults, g: ui.TextGenerationSettings, value: JsonValue) {
  if (setting.type === "title" || setting.type === "generation") {
    const old = fromJson(ui.TextGenerationSettingsSchema, value);

    if (setting.type === "title") g.threadTitleInstructions = old.threadTitleInstructions;
    else Object.assign(g, { provider: old.provider, profileId: old.profileId, model: old.model, effort: old.effort });
  } else {
    const old = fromJson(ui.ThreadDefaultsSchema, value);

    if (setting.type === "permission") d.permissionMode = old.permissionMode;
    else {
      d.provider = old.provider;
      d.providerProfileId = old.providerProfileId;
      d.useLastAgent = old.useLastAgent;
      d.models = [...d.models.filter((m) => m.provider !== providerOf(setting.harness)), ...old.models];
    }
  }
}

export function saveT3Setting(core: GatewayCore, row: LibraryRow, undo = false) {
  return core[coreState].actions.transaction(async () => {
    const setting = parseT3Setting(row.value);

    if (!setting) throw new Error("Invalid T3 selection. Scan again.");
    await core.imports.sql((sql) => configLock(sql, row.owner_user_id));

    if (setting.type === "account") return saveT3Account(core, row, setting, undo);
    const mark = (status: string) => core.imports.sql(libraryReceipt(row, status));
    const projectId = row.target["projectId"];

    if (!isString(projectId)) throw new Error("The project selection is missing. Scan again.");

    if (setting.directory) {
      const workspaces = await core.imports.sql((sql) => t3Workspaces(sql, row.owner_user_id, row.worker_id));
      const os = core.link.connections.get(row.worker_id)?.hello.host?.os ?? "";

      if (!projectId || projectFor(workspaces, os, setting.directory) !== projectId) {
        if (undo) return mark("kept");
        throw new Error("The project directory changed. Scan again.");
      }
    }

    if (setting.type === "worktree") return saveWorktreePreference(core, row, setting, projectId, undo);
    const settings = await core.settings();
    const project = settings.projects.find((p) => p.projectId === projectId);
    const d = create(ui.ThreadDefaultsSchema, projectId ? project?.threadDefaults : settings.user?.threadDefaults);
    const g = create(ui.TextGenerationSettingsSchema, settings.user?.textGeneration);
    const current = t3Replace(currentPreference(setting, d, g), projectId);
    const before = previous(setting, d, g);

    if (undo) {
      if (current !== row.target["applied"] || row.target["previous"] === undefined) return mark("kept");
      restore(setting, d, g, decodePrevious(row.target["previous"]));
    } else {
      if (current !== row.target["expected"]) throw new Error("The setting changed since the preview. Scan again.");
      const profile = instanceFor(row.worker_id, row.root_id, setting);

      if ("instance" in setting && setting.instance) {
        const receipts = await core.imports.sql((sql) => t3Accounts(sql, row.owner_user_id, row.worker_id));

        const original = receipts.some(
          (r) =>
            r.root_id === row.root_id && r.instance === setting.instance && r.harness === setting.harness && r.original,
        );

        const instance = await coreInstances(core, (s) => s.get(setting.harness, profile, row.owner_user_id));

        if (!original || !instance.workers.some((w) => w.workerId === row.worker_id && w.enabled))
          throw new Error("Import and enable the provider account on the source computer first.");
      }

      if (setting.type === "model" || setting.type === "generation") {
        const catalogs = await core.listModels(create(ui.ListModelsRequestSchema, { workerId: row.worker_id }));
        const problem = t3ModelProblem(catalogs[0]?.profiles ?? [], setting, profile);

        if (problem) throw new Error(problem);
      }

      changePreference(setting, profile, d, g);
    }

    const result = undo
      ? libraryReceipt(row, "undone")
      : libraryReceipt(row, "done", {
          target: { projectId, previous: before, applied: t3Replace(currentPreference(setting, d, g), projectId) },
          detail: row.label,
        });

    if (projectId) {
      await core.updateProjectSettings(
        create(ui.UpdateProjectSettingsRequestSchema, {
          projectId,
          threadDefaults: d,
          expectedVersion: project?.version ?? 0n,
        }),
      );
      await core.imports.sql(result);
    } else
      await core.updateUserSettings(
        create(ui.UpdateUserSettingsRequestSchema, {
          expectedVersion: settings.user?.version ?? 0n,
          ...(setting.type === "generation" || setting.type === "title"
            ? { textGeneration: g }
            : { threadDefaults: d }),
        }),
        { receipt: result },
      );
  });
}
