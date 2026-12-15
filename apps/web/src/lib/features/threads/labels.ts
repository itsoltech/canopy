import { PermissionMode, Provider } from "@canopy/contracts";
import { acpAskDescription, acpFullAccessDescription } from "@canopy/ui/acp-agent";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import type { IconName } from "#lib/shared/ui/icons.ts";
import { providerKeyOf, providerName } from "./providers.ts";

export const providerLabel = (provider: Provider): string => {
  const key = providerKeyOf(provider);

  return key ? providerName(key) : "Agent";
};

/** Permission modes offered when creating a thread (value = enum key, sent to the form action). */
export const permissionModes = [
  { value: "ASK", label: "Ask first", description: "Asks before writing files or running commands." },
  {
    value: "ACCEPT_EDITS",
    label: "Accept edits",
    description: "Edits files in the workspace, asks for everything else.",
  },
  { value: "READ_ONLY", label: "Read only", description: "Reads files, never changes them." },
  {
    value: "FULL_AUTO",
    label: "Sandbox",
    description: "Runs in a workspace sandbox. Claude needs a worker running inside WSL2 on Windows.",
  },
  { value: "FULL_ACCESS", label: "Full access", description: "Runs without asking and without a sandbox." },
] as const satisfies readonly { value: keyof typeof PermissionMode; label: string; description: string }[];

export type PermissionModeKey = (typeof permissionModes)[number]["value"];

/** Missing observations are never a selectable or sendable permission mode. */
export type PermissionDisplayMode = PermissionModeKey | "UNKNOWN";

/** A placement can leave Full auto availability unknown until it selects a worker. */
export function fullAutoAvailable(provider: Provider | undefined, os: string | undefined): boolean | undefined {
  if (!provider) return undefined;

  if (!supportsThreadPermission(provider, PermissionMode.FULL_AUTO)) return false;

  if (provider !== Provider.CLAUDE) return true;

  return os ? os !== "win32" : undefined;
}

export const isPermissionModeAvailable = (
  mode: PermissionModeKey,
  fullAuto: boolean | undefined,
  provider?: Provider,
): boolean =>
  (!provider || supportsThreadPermission(provider, PermissionMode[mode])) &&
  (mode !== "FULL_AUTO" || fullAuto !== false);

export const availablePermissionMode = (
  mode: PermissionModeKey,
  fullAuto: boolean | undefined,
  provider?: Provider,
): PermissionModeKey => (isPermissionModeAvailable(mode, fullAuto, provider) ? mode : "ASK");

export const savedFullAutoDescription =
  "Claude cannot sandbox shell commands on this native Windows worker and asks before running them.";

export function permissionDescription(
  mode: (typeof permissionModes)[number],
  fullAuto: boolean | undefined,
  provider?: Provider,
) {
  if (provider === Provider.ACP) return mode.value === "FULL_ACCESS" ? acpFullAccessDescription : acpAskDescription;

  return mode.value === "FULL_AUTO" && fullAuto ? "Runs without asking, sandboxed to the workspace." : mode.description;
}

/** A PermissionMode enum name ("ASK", "UNSPECIFIED"); not the enum's numeric reverse mapping or other keys. */
export const isPermissionModeName = (name: string): name is keyof typeof PermissionMode =>
  Object.hasOwn(PermissionMode, name) && !/^\d+$/.test(name);

export function observedPermission(mode: PermissionMode): PermissionDisplayMode {
  return permissionModes.find((m) => PermissionMode[m.value] === mode)?.value ?? "UNKNOWN";
}

/** Unspecified thread defaults use Ask first. A running turn may have no reported mode. */
export function permissionKey(mode: PermissionMode): PermissionModeKey {
  const key = observedPermission(mode);

  return key === "UNKNOWN" ? "ASK" : key;
}

const isModeKey = (mode: PermissionMode | PermissionModeKey): mode is PermissionModeKey => typeof mode === "string";

export function permissionLabel(mode: PermissionMode | PermissionDisplayMode): string {
  if (mode === "UNKNOWN") return "Unknown";
  const key = isModeKey(mode) ? mode : permissionKey(mode);

  return permissionModes.find((m) => m.value === key)?.label ?? "Ask first";
}

/** FULL_AUTO uses the amber treatment wherever it is chosen or shown. */
export const isFullAuto = (mode: PermissionMode | PermissionModeKey): boolean =>
  mode === "FULL_AUTO" || mode === PermissionMode.FULL_AUTO;

/** FULL_ACCESS runs without asking and without a sandbox: rose, and confirmed each time it is picked. */
export const isFullAccess = (mode: PermissionMode | PermissionModeKey): boolean =>
  mode === "FULL_ACCESS" || mode === PermissionMode.FULL_ACCESS;

/** A mode shown with its own warning tone (Full auto, Full access). */
export const isUnprompted = (mode: PermissionMode | PermissionModeKey): boolean =>
  isFullAuto(mode) || isFullAccess(mode);

/** A mode a new draft takes over from another thread: Full access is never inherited, it is picked again. */
export const inheritedMode = (mode: PermissionModeKey): PermissionModeKey =>
  mode === "FULL_ACCESS" ? "FULL_AUTO" : mode;

export interface PermissionLook {
  icon: IconName;
  tone: "neutral" | "amber" | "rose";
  /** The quiet tag next to the name in lists of choices. */
  badge?: string;
  iconClass: string;
  textClass: string;
}

/**
 * How a mode is shown (pills, panel, turn footer): full auto gets a warning shield and amber text, full access
 * a crossed-out shield and rose text.
 */
export function permissionLook(
  mode: PermissionMode | PermissionDisplayMode,
  fullAuto?: boolean,
  provider?: Provider,
): PermissionLook {
  if (mode === "UNKNOWN")
    return {
      icon: "question-mark-circle",
      tone: "neutral",
      iconClass: "text-muted",
      textClass: "text-muted",
    };

  if (isFullAccess(mode))
    return {
      icon: "shield-off",
      tone: "rose",
      ...(provider !== Provider.ACP && { badge: "No sandbox" }),
      iconClass: "text-rose-600 dark:text-rose-400",
      textClass: "text-rose-700 dark:text-rose-400",
    };

  return isFullAuto(mode)
    ? {
        icon: "shield-exclamation",
        tone: "amber",
        ...(fullAuto && { badge: "No prompts" }),
        iconClass: "text-amber-600 dark:text-amber-400",
        textClass: "text-amber-700 dark:text-amber-400",
      }
    : {
        icon: "shield-check",
        tone: "neutral",
        iconClass: "fill-zinc-400 dark:fill-zinc-500",
        textClass: "text-zinc-500 dark:text-zinc-400",
      };
}
