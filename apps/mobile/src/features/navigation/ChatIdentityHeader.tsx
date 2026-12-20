import type { PickerAnchor } from "../../ui/PickerPopover";
import type { ReactNode } from "react";
import Animated, { interpolate, useAnimatedStyle, useDerivedValue, type SharedValue } from "react-native-reanimated";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { IconButton } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { useColors, useTypography } from "../../ui/theme";
import { ChatHeaderFrame, inlineChatIdentity, useChatHeaderGlass } from "./ChatHeaderFrame";

export function ChatIdentityHeader({
  ref,
  name,
  label,
  onPress,
  renderAvatar,
  loading = false,
  fallbackAction,
  subtitle,
  progress,
}: {
  ref?: PickerAnchor;
  name: string;
  label: string;
  onPress: () => void;
  renderAvatar?: ((size: number) => ReactNode) | undefined;
  loading?: boolean;
  fallbackAction?: string | undefined;
  subtitle?: string | undefined;
  /** iOS private chat follows the composer from 0 (inline) to 1 (stacked). */
  progress?: SharedValue<number>;
}) {
  const c = useColors();
  const type = useTypography();
  const glass = useChatHeaderGlass();
  const fold = inlineChatIdentity || loading ? undefined : progress;

  return (
    <ChatHeaderFrame
      trailing={
        fallbackAction && <IconButton icon="information-circle" label={fallbackAction} onPress={onPress} round />
      }
    >
      <View pointerEvents="box-none" style={[layout.slot, fold && { width: "100%" }]}>
        {/* Keep the feed inset at the expanded height, including system font scaling. */}
        {fold && (
          <View pointerEvents="none" accessibilityElementsHidden style={[layout.nameplate, layout.reserve]}>
            <Text numberOfLines={1} style={type.small}>
              {name}
            </Text>
          </View>
        )}
        {loading ? (
          <Skeleton style={inlineChatIdentity ? layout.inlinePlaceholder : layout.placeholder} />
        ) : (
          <Pressable
            ref={ref}
            disabled={!renderAvatar}
            accessibilityRole={renderAvatar ? "button" : "header"}
            accessibilityLabel={label}
            accessibilityValue={subtitle ? { text: subtitle } : undefined}
            onPress={onPress}
            style={({ pressed }) => [
              layout.profile,
              inlineChatIdentity && [layout.capsule, glass],
              fold && { position: "absolute" },
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            {fold ? (
              <FoldingProfile name={name} progress={fold}>
                {renderAvatar?.(48)}
              </FoldingProfile>
            ) : (
              <>
                {renderAvatar?.(inlineChatIdentity ? 28 : 48)}
                <View style={inlineChatIdentity ? layout.inlineName : [layout.nameplate, glass]}>
                  <Text numberOfLines={1} style={[inlineChatIdentity ? type.body : type.small, { color: c.text }]}>
                    {name}
                  </Text>
                  {!!subtitle && (
                    <Text numberOfLines={1} style={[type.meta, { color: c.muted }]}>
                      {subtitle}
                    </Text>
                  )}
                </View>
              </>
            )}
          </Pressable>
        )}
      </View>
    </ChatHeaderFrame>
  );
}

function FoldingProfile({
  name,
  progress,
  children,
}: {
  name: string;
  progress: SharedValue<number>;
  children: ReactNode;
}) {
  const c = useColors();
  const { small, body } = useTypography();
  const glass = useChatHeaderGlass();

  // Give the name a head start on the way down so the mascot clears even a full-width label.
  const centered = useDerivedValue(() => interpolate(progress.get(), [0.5, 1], [0, 1], "clamp"));

  const avatar = useAnimatedStyle(() => {
    const open = progress.get();
    const center = centered.get();

    return {
      start: `${50 * center}%`,
      marginStart: -24 * center,
      top: -2 * (1 - open),
      transform: [{ scale: (28 + 20 * open) / 48 }],
    };
  });

  const plate = useAnimatedStyle(() => {
    const open = progress.get();
    const compact = 1 - open;

    return {
      marginTop: interpolate(open, [0, 0.5, 1], [0, 42, 48]),
      minHeight: 44 * compact,
      paddingStart: 44 - 32 * centered.get(),
      paddingEnd: 12 + 2 * compact,
    };
  });

  const text = useAnimatedStyle(() => ({
    fontSize: interpolate(progress.get(), [0, 1], [body.fontSize, small.fontSize]),
    lineHeight: interpolate(progress.get(), [0, 1], [body.lineHeight, small.lineHeight]),
  }));

  return (
    <>
      <Animated.View style={[layout.nameplate, glass, plate]}>
        <Animated.Text numberOfLines={1} style={[small, { color: c.text }, text]}>
          {name}
        </Animated.Text>
      </Animated.View>
      <Animated.View style={[{ position: "absolute" }, avatar]}>{children}</Animated.View>
    </>
  );
}

const layout = StyleSheet.create({
  slot: { maxWidth: "100%", alignItems: "center" },
  capsule: { flexDirection: "row", minHeight: 44, gap: 6, paddingStart: 10, paddingEnd: 14, borderRadius: 24 },
  inlineName: { flexShrink: 1 },
  inlinePlaceholder: { width: 100, height: 44, borderRadius: 22 },
  profile: { maxWidth: "100%", alignItems: "center", minWidth: 48 },
  reserve: { marginTop: 48, borderWidth: StyleSheet.hairlineWidth, opacity: 0 },
  nameplate: {
    maxWidth: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 2,
    borderRadius: 24,
  },
  placeholder: { width: 64, height: 68, borderRadius: 24 },
});
