import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { AgentTool } from "@canopy/contracts";
import { IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";
import type { PreviewSource } from "./BotChatPreview";
import { ChatPreviewImage } from "./ChatPreviewImage";
import { headerHeight, useFloatingPreview } from "./useFloatingPreview";

const Root = Platform.OS === "android" ? View : GestureHandlerRootView;

interface Props {
  source: PreviewSource;
  reserve: number;
  index: number;
  count: number;
  next: () => void;
  minimized: boolean;
  toggle: () => void;
}

function NextSource({ index, count, next }: Pick<Props, "index" | "count" | "next">) {
  const c = useColors();

  if (count < 2) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Show next preview"
      accessibilityValue={{ text: `${index + 1} of ${count}` }}
      onPress={next}
      style={({ pressed }) => [
        styles.row,
        { gap: 2, paddingHorizontal: 5, minHeight: 44, backgroundColor: pressed ? c.pressed : undefined },
      ]}
    >
      <Text style={[styles.overlayMeta, { color: c.muted, fontVariant: ["tabular-nums"] }]}>
        {index + 1}/{count}
      </Text>
      <Icon name="chevron-right" size={14} />
    </Pressable>
  );
}

export function FloatingPreview({ source, reserve, index, count, next, minimized, toggle }: Props) {
  const c = useColors();
  const { tool } = source.selection;
  const name = tool === AgentTool.BROWSER ? "Browser" : tool === AgentTool.DESKTOP ? "Desktop" : "Device";

  const icon =
    tool === AgentTool.BROWSER ? "globe-alt" : tool === AgentTool.DESKTOP ? "computer-desktop" : "device-mobile";

  const panel = useFloatingPreview(reserve, tool === AgentTool.DEVICE, minimized);

  return (
    <Root
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, panel.inset]}
      onLayout={({ nativeEvent: { layout } }) => panel.bounds.set({ width: layout.width, height: layout.height })}
    >
      <GestureDetector gesture={panel.gesture}>
        <Animated.View style={[local.window, panel.placement, { backgroundColor: c.surface, borderColor: c.line }]}>
          <View style={local.header}>
            <View
              accessible
              accessibilityLabel={`${name} preview, ${source.computer}`}
              accessibilityHint={minimized ? "Drag to move." : "Drag to move. Pinch to resize."}
              accessibilityActions={[{ name: "move", label: "Move preview to the opposite corner" }]}
              onAccessibilityAction={panel.move}
              style={[styles.row, { flex: 1, minWidth: 0, gap: 6 }]}
            >
              {!minimized && <Icon name={icon} color={c.iconStrong} />}
              <View style={styles.fill}>
                <Text numberOfLines={1} style={[styles.overlayHeading, { color: c.text }]}>
                  {name}
                </Text>
                {!minimized && (
                  <Text numberOfLines={1} style={[styles.overlayMeta, { color: c.muted }]}>
                    {source.computer}
                  </Text>
                )}
              </View>
            </View>
            <NextSource index={index} count={count} next={next} />
            {!minimized && (
              <IconButton
                icon={panel.large ? "arrows-pointing-in" : "arrows-pointing-out"}
                label={panel.large ? "Shrink preview" : "Enlarge preview"}
                onPress={panel.resize}
              />
            )}
            <IconButton
              icon={minimized ? "plus" : "minus"}
              label={minimized ? "Restore preview" : "Minimize preview"}
              onPress={toggle}
            />
          </View>
          {!minimized && panel.fits && (
            <View style={[local.picture, { backgroundColor: c.inset }]}>
              <ChatPreviewImage source={source} large={panel.large} />
            </View>
          )}
        </Animated.View>
      </GestureDetector>
    </Root>
  );
}

const local = StyleSheet.create({
  window: {
    position: "absolute",
    top: 0,
    left: 0,
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
    boxShadow: "0 2px 10px rgba(0,0,0,0.12)",
  },
  header: {
    height: headerHeight - 2,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 10,
    paddingRight: 3,
    gap: 2,
  },
  picture: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, overflow: "hidden" },
});
