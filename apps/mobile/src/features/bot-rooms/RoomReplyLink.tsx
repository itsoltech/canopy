import { Pressable, Text } from "react-native";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";

/** Link to the message a reply, or work in progress, belongs to. The timeline finds and reveals it. */
export function RoomReplyLink({ label, end = false, onPress }: { label: string; end?: boolean; onPress: () => void }) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint="Shows this message"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          gap: 6,
          maxWidth: "100%",
          paddingHorizontal: 12,
          flexDirection: end ? "row-reverse" : "row",
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      <Icon name="arrow-uturn-left" size={14} color={c.faint} />
      <Text numberOfLines={1} style={[styles.meta, { flexShrink: 1, color: c.muted }]}>
        {label}
      </Text>
    </Pressable>
  );
}
