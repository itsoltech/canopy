import type { PickerAnchor } from "../../ui/PickerPopover";
import { Text, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import type { PermissionMode, Provider, SandboxProfileBinding } from "@canopy/contracts";
import { compactEffortName, compactModelName } from "@canopy/domain/model-name";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { Skeleton } from "../../ui/Skeleton";
import { font, styles, useColors } from "../../ui/theme";
import { effortLabel } from "../models/catalog";
import { useEffortLabel } from "../settings/display";
import { permissionLabel, permissionLook } from "../threads/permissions";
import { sandboxProfileLabel } from "../threads/sandbox";

export interface ComposerModel {
  name?: string | undefined;
  profile?: string | undefined;
  provider?: Provider | undefined;
  agentId?: string | undefined;
  accessibilityName?: string | undefined;
  loading?: boolean | undefined;
  speed?: { value: string; label: string } | undefined;
  effort?: string | undefined;
  permission?: PermissionMode | undefined;
  sandbox?: SandboxProfileBinding | undefined;
}

export function ComposerModelCapsule({
  ref,
  model,
  disabled = false,
  iconOnly = false,
  onPress,
}: {
  ref?: PickerAnchor;
  model: ComposerModel;
  disabled?: boolean;
  /** Only the provider mark, for a single-line toolbar that also shows context use. */
  iconOnly?: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const effortDisplay = useEffortLabel();
  const { name, profile, provider, agentId, accessibilityName, loading, speed, effort, permission, sandbox } = model;

  const label = name
    ? `Choose model, ${accessibilityName ?? (profile ? `${profile}, ${name}` : name)}`
    : "Choose a model";

  const title = name ? [profile, compactModelName(name)].filter(Boolean).join(" · ") : label;
  const reasoning = effort !== undefined ? effortLabel(effort) : undefined;
  const look = permissionLook(permission, provider);
  const permissionColor = sandbox || look.tone === "warning" ? c.warning : look.tone === "danger" ? c.danger : c.muted;

  const summary = [
    reasoning && `Reasoning effort: ${reasoning}`,
    speed && `Speed: ${speed.label}`,
    permission !== undefined && `Permissions: ${sandbox ? sandboxProfileLabel(sandbox) : permissionLabel(permission)}`,
  ].filter(Boolean);

  return (
    <Skeleton loading={loading} style={{ maxWidth: "100%", minWidth: 44, flexShrink: 1 }}>
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={[label, ...summary].join(", ")}
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={{ top: 6, bottom: 6 }}
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          {
            minHeight: 36,
            width: iconOnly ? 36 : loading ? 128 : undefined,
            justifyContent: iconOnly ? "center" : undefined,
            paddingHorizontal: iconOnly ? 0 : 6,
            gap: 4,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: c.ring,
            backgroundColor: pressed ? c.inset : c.recess,
          },
        ]}
      >
        {provider ? (
          <ProviderIcon provider={provider} agentId={agentId} size={15} />
        ) : (
          <Icon name="cpu-chip" size={14} color={c.muted} />
        )}
        {!iconOnly && (
          <View style={[styles.row, { flexShrink: 1, gap: 4 }]}>
            <Text numberOfLines={1} style={[styles.meta, { fontFamily: font.medium, color: c.text, flexShrink: 1 }]}>
              {title}
            </Text>
            {effort !== undefined && (
              <Text
                numberOfLines={1}
                style={[styles.overlayMeta, { fontFamily: font.medium, color: c.muted, maxWidth: "50%" }]}
              >
                {compactEffortName(effortDisplay(effort))}
              </Text>
            )}
          </View>
        )}
        {permission !== undefined && (!iconOnly || sandbox || look.tone) && (
          <View
            pointerEvents="none"
            style={
              iconOnly
                ? { position: "absolute", bottom: -3, right: 0, backgroundColor: c.recess, borderRadius: 8 }
                : undefined
            }
          >
            <Icon name={sandbox ? "shield-exclamation" : look.icon} size={13} color={permissionColor} />
          </View>
        )}
        {speed && (
          <View
            pointerEvents="none"
            style={{ position: "absolute", top: -3, right: 2, borderRadius: 8, padding: 1, backgroundColor: c.recess }}
          >
            <Icon name={speed.value === "ultrafast" ? "bolt-double" : "bolt"} size={12} color={c.accent} />
          </View>
        )}
      </Pressable>
    </Skeleton>
  );
}
