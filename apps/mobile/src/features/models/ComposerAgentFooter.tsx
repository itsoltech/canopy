import { useState, type ReactNode } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import type { PermissionMode, Provider, SandboxProfileBinding } from "@canopy/contracts";
import { IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { PickerAnchorContext, PickerPopover, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { font, styles, useColors } from "../../ui/theme";
import { permissionLabel, permissionLook, PermissionPickerSheet } from "../threads/permissions";
import { sandboxProfileLabel } from "../threads/sandbox";
import type { ModelChoice } from "./catalog";
import { DisclosureIndicator } from "./ComposerDisclosure";
import { EffortSlider } from "./EffortSlider";
import { SpeedIcon, effectiveSpeed, speedLabel, SpeedPickerSheet } from "./SpeedPicker";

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
  const [panel, setPanel] = useState<"speed" | "permission">();
  const speedAnchor = usePickerAnchor();
  const permissionAnchor = usePickerAnchor();
  const showSpeed = Boolean(choice?.serviceTiers.length || hasConfiguredSpeed);
  const tier = effectiveSpeed(choice, serviceTier, inheritedServiceTier);
  const look = permissionLook(permission, provider);
  const permissionColor = look.tone === "danger" ? c.danger : sandbox || look.tone === "warning" ? c.warning : c.icon;

  const close = () => setPanel(undefined);

  return (
    <View>
      {choice && choice.efforts.length > 0 && <ComposerEffort {...{ choice, effort, canResetEffort, onEffort }} />}
      <PickerAnchorContext value={speedAnchor}>
        <SpeedPickerSheet
          visible={showSpeed && panel === "speed"}
          choice={choice}
          value={serviceTier}
          configured={hasConfiguredSpeed}
          onSelect={onSpeed}
          onClose={close}
        />
      </PickerAnchorContext>
      {sandbox ? (
        <PickerPopover anchor={permissionAnchor} title="Permissions" visible={panel === "permission"} onClose={close}>
          <View style={{ gap: 4, padding: 8 }}>
            <Text style={[styles.overlay, { color: c.text, fontFamily: font.medium }]}>
              {sandboxProfileLabel(sandbox)}
            </Text>
            <Text style={[styles.overlayMeta, { color: c.muted }]}>This thread uses its assigned sandbox profile.</Text>
          </View>
        </PickerPopover>
      ) : (
        <PickerAnchorContext value={permissionAnchor}>
          <PermissionPickerSheet
            visible={panel === "permission"}
            value={permission}
            provider={provider}
            onSelect={onPermission}
            onClose={close}
          />
        </PickerAnchorContext>
      )}
      <View
        style={[styles.row, { paddingHorizontal: 12, paddingTop: 8, gap: 6, borderTopWidth: 1, borderColor: c.rule }]}
      >
        {showSpeed && (
          <FooterToggle
            ref={speedAnchor}
            label="Speed"
            value={speedLabel(choice, serviceTier, inheritedServiceTier)}
            icon={<SpeedIcon value={tier} />}
            color={tier && tier !== "default" ? c.warning : c.text}
            expanded={panel === "speed"}
            onPress={() => setPanel("speed")}
          />
        )}
        <View style={{ flex: 1 }} />
        <FooterToggle
          ref={permissionAnchor}
          label="Permissions"
          value={sandbox ? sandboxProfileLabel(sandbox) : permissionLabel(permission)}
          icon={<Icon name={sandbox ? "shield-exclamation" : look.icon} color={permissionColor} size={16} />}
          color={permissionColor}
          expanded={panel === "permission"}
          onPress={() => setPanel("permission")}
        />
      </View>
    </View>
  );
}

function ComposerEffort({
  choice,
  effort,
  canResetEffort,
  onEffort,
}: {
  choice: ModelChoice;
  effort: string;
  canResetEffort: boolean;
  onEffort: (effort: string) => void;
}) {
  const c = useColors();
  const { height } = useWindowDimensions();

  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 1, paddingBottom: 8, borderTopWidth: 1, borderColor: c.rule }}>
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
      <EffortSlider compact={height < 760} key={choice.key} steps={choice.efforts} value={effort} onSelect={onEffort} />
    </View>
  );
}

function FooterToggle({
  ref,
  label,
  value,
  icon,
  color,
  expanded,
  onPress,
}: {
  ref: PickerAnchor;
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
      ref={ref}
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
