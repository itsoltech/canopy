import { Pressable, Text, View } from "react-native";
import { PermissionMode, type Provider, type SandboxProfileBinding } from "@canopy/contracts";
import type { IconName } from "@canopy/ui/icons";
import { Icon } from "../../ui/Icon";
import { font, styles, useColors } from "../../ui/theme";
import {
  permissionDescription,
  permissionLabel,
  permissionLook,
  permissionModes,
  supportsPermission,
} from "../threads/permissions";
import { sandboxProfileLabel } from "../threads/sandbox";

const icons = new Map<PermissionMode, IconName>([
  [PermissionMode.ASK, "lock-closed"],
  [PermissionMode.ACCEPT_EDITS, "pencil-square"],
  [PermissionMode.READ_ONLY, "eye"],
  [PermissionMode.FULL_AUTO, "shield-exclamation"],
  [PermissionMode.FULL_ACCESS, "shield-off"],
]);

export function AgentPermissionOptions({
  value,
  provider,
  sandbox,
  onSelect,
}: {
  value: PermissionMode;
  provider?: Provider | undefined;
  sandbox?: SandboxProfileBinding | undefined;
  onSelect: (mode: PermissionMode) => void;
}) {
  const c = useColors();
  const current = value || PermissionMode.ASK;

  const description = sandbox
    ? "This thread uses its assigned sandbox profile."
    : permissionDescription(current, provider);

  return (
    <View style={{ padding: 12, gap: 8, backgroundColor: c.recess, borderRadius: 12 }}>
      {!sandbox && (
        <View
          accessibilityRole="radiogroup"
          style={{ flexDirection: "row", backgroundColor: c.inset, padding: 3, borderRadius: 10 }}
        >
          {permissionModes
            .filter(({ mode }) => supportsPermission(mode, provider))
            .map(({ mode, label }) => {
              const look = permissionLook(mode);
              const color = look.tone === "danger" ? c.danger : look.tone === "warning" ? c.warning : c.icon;

              return (
                <Pressable
                  key={mode}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityHint={permissionDescription(mode, provider)}
                  accessibilityState={{ checked: current === mode }}
                  onPress={() => onSelect(mode)}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 44,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 8,
                    backgroundColor: pressed || current === mode ? c.overlay : "transparent",
                  })}
                >
                  <Icon name={icons.get(mode) ?? look.icon} color={color} size={19} />
                </Pressable>
              );
            })}
        </View>
      )}
      <View style={{ gap: 2 }}>
        <Text style={[styles.overlay, { color: c.text, fontFamily: font.medium }]}>
          {sandbox ? sandboxProfileLabel(sandbox) : permissionLabel(current)}
        </Text>
        <Text style={[styles.overlayMeta, { color: c.muted }]}>{description}</Text>
      </View>
    </View>
  );
}
