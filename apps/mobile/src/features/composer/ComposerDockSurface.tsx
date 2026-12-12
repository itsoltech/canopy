import type { PickerAnchor } from "../../ui/PickerPopover";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "../../ui/Icon";
import { Skeleton } from "../../ui/Skeleton";
import { styles, useColors } from "../../ui/theme";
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

export function ComposerEnvironment({
  compact = false,
  keepWhileWriting = false,
  children,
}: {
  compact?: boolean;
  keepWhileWriting?: boolean;
  children: ReactNode;
}) {
  const { focused, holding } = useComposerMotion();

  return (
    <ComposerFold
      open={!compact && (keepWhileWriting || !focused) && !holding}
      hideWhileWriting={!keepWhileWriting}
      expandedHeight={composerGeometry.environment}
    >
      <View style={[styles.row, { minHeight: composerGeometry.environment, paddingHorizontal: 4, gap: 6 }]}>
        {children}
      </View>
    </ComposerFold>
  );
}

export function ComposerWorkerButton({
  ref,
  name,
  status,
  branch,
  worktree,
  loading,
  disabled,
  label,
  onPress,
}: {
  ref?: PickerAnchor;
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
      ref={ref}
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
