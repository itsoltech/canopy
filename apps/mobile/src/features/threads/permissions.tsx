import { acpAskDescription, acpFullAccessConfirmation, acpFullAccessDescription } from "@canopy/ui/acp-agent";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { useRef } from "react";
import { Alert } from "react-native";
import { PermissionMode, Provider } from "@canopy/contracts";
import type { IconName } from "@canopy/ui/icons";
import { PickerSheet } from "../../ui/Picker";

/** Permission modes as the web composers offer them (labels and descriptions match apps/web threads/labels.ts). */
export const permissionModes = [
  { mode: PermissionMode.ASK, label: "Ask first", description: "Asks before writing files or running commands." },
  {
    mode: PermissionMode.ACCEPT_EDITS,
    label: "Accept edits",
    description: "Edits files in the workspace, asks for everything else.",
  },
  { mode: PermissionMode.READ_ONLY, label: "Read only", description: "Reads files, never changes them." },
  {
    mode: PermissionMode.FULL_AUTO,
    label: "Sandbox",
    description: "Runs without asking, sandboxed to the workspace.",
  },
  { mode: PermissionMode.FULL_ACCESS, label: "Full access", description: "Runs without asking and without a sandbox." },
] as const;

export const availablePermission = (provider: Provider | undefined, mode: PermissionMode): PermissionMode =>
  provider && !supportsThreadPermission(provider, mode) ? PermissionMode.ASK : mode;

export const permissionLabel = (mode: PermissionMode | undefined) =>
  permissionModes.find((m) => m.mode === mode)?.label ?? "Ask first";

export function permissionDescription(mode: PermissionMode, provider?: Provider): string | undefined {
  if (provider === Provider.ACP)
    return mode === PermissionMode.FULL_ACCESS ? acpFullAccessDescription : acpAskDescription;

  return permissionModes.find((option) => option.mode === mode)?.description;
}

export const supportsPermission = (mode: PermissionMode, provider?: Provider, workerOs?: string) =>
  !provider || supportsThreadPermission(provider, mode, workerOs);

/** Full auto: amber with a warning shield. Full access has no sandbox either: rose with a crossed-out shield. */
export interface PermissionLook {
  icon: IconName;
  tone?: "warning" | "danger";
  /** The quiet tag next to the name in lists of choices. */
  badge?: string;
}

export function permissionLook(mode: PermissionMode | undefined, provider?: Provider): PermissionLook {
  if (mode === PermissionMode.FULL_ACCESS)
    return { icon: "shield-off", tone: "danger", ...(provider !== Provider.ACP && { badge: "No sandbox" }) };

  if (mode === PermissionMode.FULL_AUTO) return { icon: "shield-exclamation", tone: "warning", badge: "No prompts" };

  return { icon: "shield-check" };
}

/** Shared confirmation for owner-selected thread, bot and subagent settings. */
export function pickPermission(
  mode: PermissionMode,
  current: PermissionMode,
  onSelect: (mode: PermissionMode) => void,
  description = "The agent edits files and runs commands without asking. No sandbox keeps it in the workspace. It can change any file this computer’s worker can reach and use the network.",
) {
  if (mode !== PermissionMode.FULL_ACCESS || mode === current) return onSelect(mode);
  Alert.alert("Turn on full access?", description, [
    { text: "Cancel", style: "cancel" },
    { text: "Turn on full access", style: "destructive", onPress: () => onSelect(mode) },
  ]);
}

/** Picks a mode; Full access is confirmed each time it is picked. */
export function PermissionPickerSheet({
  visible,
  onClose,
  value,
  provider,
  workerOs,
  onSelect,
  fullAccessDescription,
}: {
  visible: boolean;
  onClose: () => void;
  value: PermissionMode | undefined;
  provider?: Provider | undefined;
  workerOs?: string | undefined;
  onSelect: (mode: PermissionMode) => void;
  fullAccessDescription?: string;
}) {
  const current = value === PermissionMode.UNSPECIFIED || value === undefined ? PermissionMode.ASK : value;

  const confirm = useRef(false);

  function confirmAfterDismiss() {
    if (!confirm.current) return;
    confirm.current = false;
    pickPermission(
      PermissionMode.FULL_ACCESS,
      current,
      onSelect,
      fullAccessDescription ?? (provider === Provider.ACP ? acpFullAccessConfirmation : undefined),
    );
  }

  return (
    <PickerSheet
      title="Permissions"
      visible={visible}
      onClose={onClose}
      value={current}
      onDismiss={confirmAfterDismiss}
      onSelect={(mode) => {
        if (mode === PermissionMode.FULL_ACCESS && mode !== current) confirm.current = true;
        else onSelect(mode);
      }}
      sections={[
        {
          options: permissionModes.flatMap((m) =>
            !supportsPermission(m.mode, provider, workerOs)
              ? []
              : [
                  {
                    value: m.mode,
                    label: m.label,
                    description: permissionDescription(m.mode, provider),
                    ...permissionLook(m.mode, provider),
                  },
                ],
          ),
        },
      ]}
    />
  );
}
