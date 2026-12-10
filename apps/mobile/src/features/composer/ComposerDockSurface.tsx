import type { ReactNode } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";
import type { PermissionMode, Provider, SandboxProfileBinding } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { Skeleton } from "../../ui/Skeleton";
import { font, styles, useColors } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { permissionLabel, permissionLook } from "../threads/permissions";
import { sandboxProfileLabel } from "../threads/sandbox";
import { ComposerFold, useComposerMotion } from "./ComposerFold";
import { composerGeometry } from "./geometry";

export function ComposerDockSurface({ children }: { children: ReactNode }) {
  const c = useColors();

  return (
    <View
      style={{
        backgroundColor: c.well,
        borderColor: c.rule,
        borderRadius: 20,
        borderWidth: composerGeometry.dockBorder,
        padding: composerGeometry.dockPadding,
      }}
    >
      {children}
    </View>
  );
}

export function ComposerEnvironment({ compact = false, children }: { compact?: boolean; children: ReactNode }) {
  const { focused, holding } = useComposerMotion();

  return (
    <ComposerFold open={!compact && !focused && !holding} expandedHeight={composerGeometry.environment}>
      <View style={[styles.row, { minHeight: composerGeometry.environment, paddingHorizontal: 4, gap: 6 }]}>
        {children}
      </View>
    </ComposerFold>
  );
}

export function ComposerWorkerButton({
  name,
  status,
  branch,
  worktree,
  loading,
  disabled,
  label,
  onPress,
}: {
  name: string;
  status?: string | undefined;
  branch?: string | undefined;
  worktree?: boolean;
  loading?: boolean;
  disabled?: boolean;
  label: string;
  onPress: () => void;
}) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: loading, disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8 }}
      style={({ pressed }) => [
        styles.row,
        {
          flex: 1,
          minWidth: 0,
          minHeight: 32,
          gap: 5,
          paddingHorizontal: 6,
          borderRadius: 10,
          backgroundColor: pressed ? c.pressed : "transparent",
        },
      ]}
    >
      <Icon name="computer-desktop" size={14} color={status ? c.warning : c.muted} />
      <Text numberOfLines={1} style={[styles.meta, { color: status ? c.warning : c.soft, flexShrink: 1 }]}>
        {name}
      </Text>
      {status ? (
        <Text numberOfLines={1} style={[styles.meta, { color: c.warning, flexShrink: 1 }]}>
          {status}
        </Text>
      ) : loading ? (
        <Skeleton style={{ width: 64, height: 14 }} />
      ) : branch ? (
        <View style={[styles.row, { flexShrink: 2, minWidth: 0, gap: 3, marginLeft: 3 }]}>
          <Icon name={worktree ? "square-2-stack" : "git-fork"} size={13} color={c.faint} />
          <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.meta, { color: c.muted, flexShrink: 1 }]}>
            {branch}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function ComposerPermissionCapsule({
  mode,
  provider,
  sandbox,
  disabled,
  onPress,
}: {
  mode: PermissionMode | undefined;
  provider?: Provider | undefined;
  sandbox?: SandboxProfileBinding | undefined;
  disabled?: boolean | undefined;
  onPress: () => void;
}) {
  const c = useColors();
  const look = permissionLook(mode, provider);

  const tone = useTone(
    sandbox || look.tone === "warning" ? "amber" : look.tone === "danger" ? "rose" : "neutral",
  ).badge;

  const title = sandbox ? sandboxProfileLabel(sandbox) : permissionLabel(mode);

  const style: ViewStyle[] = [
    styles.row,
    {
      flexShrink: 1,
      minHeight: 28,
      paddingLeft: 8,
      paddingRight: 10,
      gap: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: tone.ring,
    },
  ];

  const content = (
    <>
      <Icon name={sandbox ? "shield-exclamation" : look.icon} size={13} color={tone.text} />
      <Text numberOfLines={1} style={[styles.meta, { fontFamily: font.medium, color: tone.text, flexShrink: 1 }]}>
        {title}
      </Text>
    </>
  );

  if (sandbox)
    return (
      <View
        accessible
        accessibilityLabel={title}
        style={[style, { maxWidth: "56%", backgroundColor: tone.background }]}
      >
        {content}
      </View>
    );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Choose permissions, ${title}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={{ top: 10, bottom: 10, left: 3, right: 3 }}
      onPress={onPress}
      style={({ pressed }) => [style, { maxWidth: "48%", backgroundColor: pressed ? c.pressed : tone.background }]}
    >
      {content}
    </Pressable>
  );
}
