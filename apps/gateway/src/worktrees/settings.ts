import { toJson, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

export {
  mergeSettings,
  resolveScope,
  storedSettings,
  WORKTREE_DEFAULTS,
  type ResolvedScope,
} from "../store/worktree-settings.ts";

export function settingsJson(settings: ui.WorktreeSettings): JsonValue {
  return toJson(ui.WorktreeSettingsSchema, settings);
}

/** Branch prefixes and remote names: what git accepts in a ref component, kept short. */
const REF_PART = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

/** Why the overrides cannot be saved, or undefined. */
export function settingsProblem(settings: ui.WorktreeSettings, isAbsolute: (path: string) => boolean) {
  if (
    settings.cleanupInactiveDays !== undefined &&
    (!Number.isInteger(settings.cleanupInactiveDays) || settings.cleanupInactiveDays > 3650)
  )
    return "inactive days must be between 0 and 3650";

  if (
    settings.location &&
    (settings.location.includes("\0") || settings.location.length > 1024 || !isAbsolute(settings.location))
  )
    return "the worktree location must be an absolute path";

  if (
    settings.branchPrefix !== undefined &&
    (!REF_PART.test(settings.branchPrefix) ||
      settings.branchPrefix.includes("..") ||
      settings.branchPrefix.endsWith(".") ||
      settings.branchPrefix.endsWith(".lock"))
  )
    return "the branch prefix may use letters, digits, '.', '_' and '-'";

  if (settings.remote !== undefined && !REF_PART.test(settings.remote)) return "unknown remote name";

  if (
    ![ui.BranchNaming.UNSPECIFIED, ui.BranchNaming.SEMANTIC, ui.BranchNaming.PREFIX, ui.BranchNaming.TITLE].includes(
      settings.branchNaming,
    )
  )
    return "unknown branch naming mode";

  if (
    ![ui.WorkspaceMode.UNSPECIFIED, ui.WorkspaceMode.CHECKOUT, ui.WorkspaceMode.NEW_WORKTREE].includes(
      settings.defaultMode,
    )
  )
    return "choose current checkout or new worktree as the default workspace";

  return undefined;
}
