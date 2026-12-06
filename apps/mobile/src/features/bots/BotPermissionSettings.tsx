import { useAppearance } from "../../state/appearance";
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { PermissionMode, type bots } from "@canopy/contracts";
import {
  BOT_APPROVAL_OPTIONS,
  BOT_THREAD_PERMISSION_OPTIONS,
  BOT_TRUSTED_RUN_PERMISSIONS,
} from "@canopy/domain/bot-chat";
import { PickerSheet, SelectField } from "../../ui/Picker";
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
  const [picker, setPicker] = useState("");
  const options = picker === "policy" ? BOT_APPROVAL_OPTIONS : BOT_THREAD_PERMISSION_OPTIONS;

  const threadPermission =
    config.threadPermission && config.threadPermission !== "same_bot" ? config.threadPermission : "user_default";

  return (
    <View style={{ gap: 12 }}>
      <Text style={[styles.meta, { color: c.muted }]}>
        Protected actions and changes to the bot’s model or permissions always ask first.
      </Text>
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
        label="Ask for approval"
        value={
          BOT_APPROVAL_OPTIONS.find((o) => o.value === (config.approvalPolicy || "safe"))?.label ?? "Ask before changes"
        }
        disabled={disabled}
        onPress={() => setPicker("policy")}
      />
      {threadsEnabled && (
        <>
          <SelectField
            label="Threads started by this bot"
            value={BOT_THREAD_PERMISSION_OPTIONS.find((o) => o.value === threadPermission)?.label ?? "Inherit default"}
            disabled={disabled}
            onPress={() => setPicker("thread")}
          />
          <Text style={[styles.meta, { color: c.muted }]}>Thread tool requests also appear in this bot’s chat.</Text>
        </>
      )}
      <PickerSheet
        title={picker === "policy" ? "Ask for approval" : "Threads started by this bot"}
        visible={picker === "policy" || (picker === "thread" && threadsEnabled)}
        onClose={() => setPicker("")}
        value={picker === "policy" ? config.approvalPolicy || "safe" : threadPermission}
        sections={[{ options }]}
        onSelect={(value) => {
          const save = () =>
            onChange({ ...config, [picker === "policy" ? "approvalPolicy" : "threadPermission"]: value });

          if (picker !== "policy" && value === "full_access")
            pickPermission(PermissionMode.FULL_ACCESS, PermissionMode.UNSPECIFIED, save);
          else save();
        }}
      />
    </View>
  );
}
