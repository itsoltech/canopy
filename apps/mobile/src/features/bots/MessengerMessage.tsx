import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { messengerHeader, messengerPreview, type ChatMessageView } from "@canopy/domain/bot-chat";
import { connectorMarks } from "@canopy/ui/connector-marks";
import { useAnchoredToggle } from "../../ui/feed-anchor";
import { Icon } from "../../ui/Icon";
import type { PickerAnchor } from "../../ui/PickerPopover";
import { Chevron } from "../../ui/MotionViews";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { TimelineDisclosure } from "../timeline/TimelineDisclosure";

/** Remember open messages across virtual row unmounts for the lifetime of this conversation. */
export const OpenMessengerMessages = createContext<Set<string> | null>(null);

export function MessengerMessage({
  ref,
  width = "100%",
  direction,
  message,
  onActions,
  children,
}: {
  ref: PickerAnchor;
  width?: ViewStyle["width"];
  direction: NonNullable<ChatMessageView["messengerDirection"]>;
  message: ChatMessageView;
  onActions: () => void;
  children: ReactNode;
}) {
  const memory = useContext(OpenMessengerMessages);
  const [open, setOpen] = useState(() => memory?.has(message.id) ?? false);
  const { header, toggle } = useAnchoredToggle();
  const c = useColors();
  const type = useTypography();
  const { provider, context, title, author } = messengerHeader(direction, message.messengerLabel);
  const preview = open ? "" : messengerPreview(message);
  const mark = provider && connectorMarks.get(provider.toLowerCase());

  function toggleOpen() {
    toggle(() => {
      if (open) memory?.delete(message.id);
      else memory?.add(message.id);
      setOpen(!open);
    });
  }

  return (
    <View
      style={{
        width,
        maxWidth: 576,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: c.line,
        overflow: "hidden",
      }}
    >
      <Animated.View ref={header} collapsable={false}>
        <Pressable
          ref={ref}
          accessibilityRole="button"
          accessibilityLabel={[title, open ? context : author, preview].filter(Boolean).join(". ")}
          accessibilityState={{ expanded: open }}
          accessibilityActions={[{ name: "longpress", label: "Message actions" }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "longpress") onActions();
          }}
          onPress={toggleOpen}
          onLongPress={onActions}
          style={({ pressed }) => ({
            justifyContent: "center",
            minHeight: 44,
            paddingHorizontal: 12,
            paddingVertical: 8,
            gap: 4,
            backgroundColor: pressed ? c.pressed : open ? c.well : "transparent",
          })}
        >
          <View style={styles.row}>
            {mark ? (
              <Svg width={16} height={16} viewBox="0 0 24 24" accessible={false}>
                <Path d={mark} fill={c.soft} />
              </Svg>
            ) : (
              <Icon name={direction === "sent" ? "paper-airplane" : "arrow-down-tray"} color={c.soft} />
            )}
            <Text
              numberOfLines={open ? undefined : 1}
              style={[
                type.small,
                weightedFont(type.small.fontFamily, "semibold"),
                { color: c.text },
                open ? { flex: 1 } : { maxWidth: "50%" },
              ]}
            >
              {open ? title : author || title}
            </Text>
            {!open && (
              <Text numberOfLines={1} style={[type.small, { flex: 1, color: c.muted }]}>
                {preview}
              </Text>
            )}
            <Chevron open={open} size={14} color={c.muted} />
          </View>
          {open && context ? <Text style={[type.small, { color: c.muted }]}>{context}</Text> : null}
        </Pressable>
      </Animated.View>
      <TimelineDisclosure open={open}>
        {message.text || message.quotes?.length || message.links?.length || message.attachments?.length ? (
          <View style={{ gap: 8, paddingVertical: 8, paddingHorizontal: 12, borderTopWidth: 1, borderColor: c.line }}>
            {children}
          </View>
        ) : null}
      </TimelineDisclosure>
    </View>
  );
}
