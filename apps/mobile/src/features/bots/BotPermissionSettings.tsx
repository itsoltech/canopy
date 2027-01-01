import { useAppearance } from "../../state/appearance";
import { useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { PermissionMode, type bots } from "@canopy/contracts";
import {
  BOT_APPROVAL_OPTIONS,
  BOT_FULL_ACCESS_CONFIRMATION,
  BOT_PERMISSIONS_DESCRIPTION,
  BOT_THREAD_PERMISSION_DESCRIPTION,
  BOT_THREAD_PERMISSION_OPTIONS,
  BOT_TRUSTED_RUN_PERMISSIONS,
} from "@canopy/domain/bot-chat";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { styles, useColors } from "../../ui/theme";
import { SettingToggle } from "../settings/SettingsGroup";
import { BotCapabilitySettings } from "./BotCapabilitySettings";
import { pickPermission } from "../threads/permissions";

export function BotPermissionSettings({
  config,
  onChange,
  projectAccess,
  disabled,
}: {
  config: bots.BotConfiguration;
  onChange: (config: bots.BotConfiguration) => void;
  projectAccess?: ReactNode;
  disabled: boolean;
}) {
  const c = useColors();
  const { threadsEnabled } = useAppearance();
  const policyAnchor = usePickerAnchor();
  const threadAnchor = usePickerAnchor();

  const [picker, setPicker] = useState<{ kind: "policy" | "thread"; visible: boolean }>({
    kind: "policy",
    visible: false,
  });

  const isPolicy = picker.kind === "policy";
  const pendingConfirm = useRef<(() => void) | null>(null);

  const options = isPolicy
    ? BOT_APPROVAL_OPTIONS.map((option) => ({
        ...option,
        ...(option.value === "full_access" && { tone: "danger" as const }),
      }))
    : BOT_THREAD_PERMISSION_OPTIONS.map((option) => ({
        ...option,
        ...(option.value === "full_access" && { tone: "danger" as const }),
      }));

  const currentPolicy = config.approvalPolicy || "safe";

  const threadPermission =
    config.threadPermission && config.threadPermission !== "same_bot" ? config.threadPermission : "user_default";

  function confirmAfterDismiss() {
    const run = pendingConfirm.current;

    if (!run) return;
    pendingConfirm.current = null;
    run();
  }

  return (
    <View style={{ gap: 12 }}>
      <Text style={[styles.meta, { color: c.muted }]}>{BOT_PERMISSIONS_DESCRIPTION}</Text>
      {config.trustedRunPermissions !== undefined && (
        <SettingToggle
          title={BOT_TRUSTED_RUN_PERMISSIONS.label}
          description={BOT_TRUSTED_RUN_PERMISSIONS.description}
          value={config.trustedRunPermissions}
          onChange={(trustedRunPermissions) => onChange({ ...config, trustedRunPermissions })}
          disabled={disabled}
        >
          <Text style={[styles.meta, { color: c.muted }]}>{BOT_TRUSTED_RUN_PERMISSIONS.replies}</Text>
        </SettingToggle>
      )}
      <BotCapabilitySettings config={config} onChange={onChange} disabled={disabled} />
      <Text style={[styles.meta, { color: c.muted }]}>
        Files stay separate from your projects. Downloads require Files. Connections keep their own permissions.
      </Text>
      {projectAccess}
      <SelectField
        ref={policyAnchor}
        label="Ask for approval"
        value={BOT_APPROVAL_OPTIONS.find((o) => o.value === currentPolicy)?.label ?? "For actions that need care"}
        tone={currentPolicy === "full_access" ? "danger" : undefined}
        disabled={disabled}
        expanded={isPolicy && picker.visible}
        onPress={() => setPicker({ kind: "policy", visible: true })}
      />
      {threadsEnabled && (
        <>
          <SelectField
            ref={threadAnchor}
            label="Threads started by this bot"
            value={BOT_THREAD_PERMISSION_OPTIONS.find((o) => o.value === threadPermission)?.label ?? "Inherit default"}
            tone={threadPermission === "full_access" ? "danger" : undefined}
            disabled={disabled}
            expanded={!isPolicy && picker.visible}
            onPress={() => setPicker({ kind: "thread", visible: true })}
          />
          <Text style={[styles.meta, { color: c.muted }]}>{BOT_THREAD_PERMISSION_DESCRIPTION}</Text>
        </>
      )}
      <PickerSheet
        anchor={isPolicy ? policyAnchor : threadAnchor}
        title={isPolicy ? "Ask for approval" : "Threads started by this bot"}
        visible={picker.visible && (isPolicy || threadsEnabled)}
        onClose={() => setPicker({ ...picker, visible: false })}
        onDismiss={confirmAfterDismiss}
        value={isPolicy ? currentPolicy : threadPermission}
        sections={[{ options }]}
        onSelect={(value) => {
          const current = isPolicy ? currentPolicy : threadPermission;

          const save = () => onChange({ ...config, [isPolicy ? "approvalPolicy" : "threadPermission"]: value });

          if (value === "full_access" && current !== "full_access") {
            pendingConfirm.current = () =>
              pickPermission(
                PermissionMode.FULL_ACCESS,
                PermissionMode.UNSPECIFIED,
                save,
                isPolicy ? BOT_FULL_ACCESS_CONFIRMATION : undefined,
              );
          } else save();
        }}
      />
    </View>
  );
}
