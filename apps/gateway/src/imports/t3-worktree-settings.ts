import { jsonRows } from "../sql-values.ts";
import { Effect, Schema } from "effect";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { T3Worktree } from "@canopy/domain/t3-settings";
import { SqlClient } from "effect/sql";
import type { GatewayCore } from "../core/core.ts";
import { libraryReceipt, type LibraryRow } from "./library-store.ts";
import { storedSettings } from "../worktrees/index.ts";
import type { WorktreeScopeRow } from "../store/worktrees.ts";
import { t3Replace } from "./t3-settings.ts";

const isString = Schema.is(Schema.String);

/** Include only explicit settings at the destination scope. Any broader preferences keep their existing scope. */
export const t3WorktreeScopes = (sql: SqlClient.SqlClient, owner: string, worker: string) =>
  sql<WorktreeScopeRow>`
  SELECT project_id,worker_id,settings,version FROM worktree_settings WHERE owner_user_id=${owner} AND worker_id=${worker}`.pipe(
    Effect.provideService(SqlClient.SafeIntegers, true),
    Effect.map(jsonRows(sql, "settings")),
  );

export function worktreeValue(settings: ui.WorktreeSettings, field: T3Worktree["field"]) {
  if (field === "defaultMode") {
    if (settings.defaultMode === ui.WorkspaceMode.CHECKOUT) return "local";

    return settings.defaultMode === ui.WorkspaceMode.NEW_WORKTREE ? "worktree" : "";
  }

  return String(settings[field] ?? "");
}

export function previewWorktree(setting: T3Worktree, rows: readonly WorktreeScopeRow[], projectId: string) {
  const row = rows.find((r) => (r.project_id ?? "") === projectId);

  return row ? worktreeValue(storedSettings(row.settings), setting.field) : "";
}

export function worktreeLabel(setting: T3Worktree, value: string) {
  if (setting.field === "defaultMode") return value === "local" ? "Current checkout" : "New worktree";

  if (setting.field === "startFromRemote") return value === "true" ? "Remote branch" : "Local branch";

  return value;
}

function changeScope(settings: ui.WorktreeSettings, field: T3Worktree["field"], value: string) {
  if (field === "defaultMode") {
    const modes = new Map([
      ["local", ui.WorkspaceMode.CHECKOUT],
      ["worktree", ui.WorkspaceMode.NEW_WORKTREE],
    ]);

    if (value && !modes.has(value)) throw new Error("Unknown workspace mode.");
    settings.defaultMode = modes.get(value) ?? ui.WorkspaceMode.UNSPECIFIED;
  } else if (field === "startFromRemote") {
    if (value && value !== "true" && value !== "false") throw new Error("Unknown remote branch preference.");
    settings.startFromRemote = value ? value === "true" : undefined;
  } else settings[field] = value || undefined;
}

export async function saveWorktreePreference(
  core: GatewayCore,
  row: LibraryRow,
  setting: T3Worktree,
  projectId: string,
  undo: boolean,
) {
  const scope = { workerId: row.worker_id, projectId };
  const { worktrees } = core;
  const { settings, version } = await worktrees.getWorktreeSettings(create(ui.GetWorktreeSettingsRequestSchema, scope));
  const own = settings ?? create(ui.WorktreeSettingsSchema);
  const previous = worktreeValue(own, setting.field);

  if (undo) {
    if (previous !== setting.value) return core.imports.sql(libraryReceipt(row, "kept"));
    const old = row.target["previous"];

    if (!isString(old)) throw new Error("Missing previous worktree preference.");
    changeScope(own, setting.field, old);
  } else {
    if (t3Replace(previous, projectId) !== row.target["expected"])
      throw new Error("The worktree setting changed. Scan again.");
    changeScope(own, setting.field, setting.value);
  }

  await worktrees.updateWorktreeSettings(
    create(ui.UpdateWorktreeSettingsRequestSchema, { ...scope, settings: own, expectedVersion: version }),
  );
  await core.imports.sql(
    undo
      ? libraryReceipt(row, "undone")
      : libraryReceipt(row, "done", { target: { projectId, previous }, detail: worktreeLabel(setting, setting.value) }),
  );
}
