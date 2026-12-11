import { useState, type ReactNode } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import type { PermissionMode, Provider, SandboxProfileBinding } from "@canopy/contracts";
import { IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { PickerRow } from "../../ui/Picker";
import { font, styles, useColors } from "../../ui/theme";
import { permissionLabel, permissionLook } from "../threads/permissions";
import { sandboxProfileLabel } from "../threads/sandbox";
import { AgentPermissionOptions } from "./AgentPermissionOptions";
import type { ModelChoice } from "./catalog";
import { ComposerDisclosure, DisclosureIndicator, type ComposerPanel } from "./ComposerDisclosure";
import { EffortSlider } from "./EffortSlider";
import { SpeedIcon, effectiveSpeed, speedLabel, speedOptions } from "./SpeedPicker";

export function ComposerAgentFooter({
  choice,
  effort,
  canResetEffort,
  onEffort,
  serviceTier,
  inheritedServiceTier,
  hasConfiguredSpeed,
  onSpeed,
  permission,
  provider,
  sandbox,
  onPermission,
}: {
  choice: ModelChoice | undefined;
  effort: string;
  canResetEffort: boolean;
  onEffort: (effort: string) => void;
  serviceTier: string;
  inheritedServiceTier?: string | undefined;
  hasConfiguredSpeed: boolean;
  onSpeed: (serviceTier: string) => void;
  permission: PermissionMode;
  provider?: Provider | undefined;
  sandbox?: SandboxProfileBinding | undefined;
  onPermission: (mode: PermissionMode) => void;
}) {
  const c = useColors();
  const [panel, setPanel] = useState<ComposerPanel>();
  const showSpeed = Boolean(choice?.serviceTiers.length || hasConfiguredSpeed);
  const activePanel = panel === "speed" && !showSpeed ? undefined : panel;
  const tier = effectiveSpeed(choice, serviceTier, inheritedServiceTier);
  const look = permissionLook(permission, provider);
  const permissionColor = look.tone === "danger" ? c.danger : sandbox || look.tone === "warning" ? c.warning : c.icon;

  function toggle(next: ComposerPanel) {
    Keyboard.dismiss();
    setPanel((current) => (current === next ? undefined : next));
  }

  return (
    <View>
      {choice && choice.efforts.length > 0 && (
        <View
          style={{ paddingHorizontal: 16, paddingTop: 1, paddingBottom: 8, borderTopWidth: 1, borderColor: c.rule }}
        >
          <View style={[styles.row, { justifyContent: "space-between", gap: 8 }]}>
            <Text
              accessibilityRole="header"
              style={[styles.overlay, { color: c.text, fontFamily: font.medium, flexShrink: 1 }]}
            >
              Reasoning effort
            </Text>
            <View style={[styles.row, { gap: 4 }]}>
              {!canResetEffort && <Text style={[styles.overlayMeta, { color: c.muted }]}>Default</Text>}
              <IconButton
                icon="arrow-uturn-left"
                label="Reset reasoning effort to default"
                size="sm"
                disabled={!canResetEffort}
                onPress={() => onEffort("")}
              />
            </View>
          </View>
          <EffortSlider key={choice.key} steps={choice.efforts} value={effort} onSelect={onEffort} />
        </View>
      )}
      <ComposerDisclosure
        panel={activePanel}
        permissions={<AgentPermissionOptions value={permission} {...{ provider, sandbox, onSelect: onPermission }} />}
        speed={speedOptions(choice).map((option) => (
          <PickerRow
            key={option.id}
            option={{ value: option.id, label: option.name, leading: <SpeedIcon value={option.id} /> }}
            selected={option.id === serviceTier}
            checkable="radio"
            onPress={() => {
              onSpeed(option.id);
              setPanel(undefined);
            }}
          />
        ))}
      />
      <View
        style={[styles.row, { paddingHorizontal: 12, paddingTop: 8, gap: 6, borderTopWidth: 1, borderColor: c.rule }]}
      >
        {showSpeed && (
          <FooterToggle
            label="Speed"
            value={speedLabel(choice, serviceTier, inheritedServiceTier)}
            icon={<SpeedIcon value={tier} />}
            color={tier && tier !== "default" ? c.warning : c.text}
            expanded={panel === "speed"}
            onPress={() => toggle("speed")}
          />
        )}
        <View style={{ flex: 1 }} />
        <FooterToggle
          label="Permissions"
          value={sandbox ? sandboxProfileLabel(sandbox) : permissionLabel(permission)}
          icon={<Icon name={sandbox ? "shield-exclamation" : look.icon} color={permissionColor} size={16} />}
          color={permissionColor}
          expanded={panel === "permission"}
          onPress={() => toggle("permission")}
        />
      </View>
    </View>
  );
}

function FooterToggle({
  label,
  value,
  icon,
  color,
  expanded,
  onPress,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  color: string;
  expanded: boolean;
  onPress: () => void;
}) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityState={{ expanded }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          gap: 6,
          minHeight: 44,
          minWidth: 0,
          flexShrink: 1,
          paddingHorizontal: 10,
          borderRadius: 10,
          backgroundColor: pressed || expanded ? c.pressed : c.inset,
        },
      ]}
    >
      {icon}
      <Text numberOfLines={1} style={[styles.overlay, { color, flexShrink: 1, fontFamily: font.medium }]}>
        {value}
      </Text>
      <DisclosureIndicator expanded={expanded} color={c.muted} />
    </Pressable>
  );
}
