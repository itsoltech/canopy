import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Chevron, Expand } from "../../ui/MotionViews";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";

export function Disclosure({
  title,
  detail,
  children,
  defaultOpen = false,
}: {
  title: string;
  detail?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const c = useColors();
  const type = useTypography();

  return (
    <View style={[layout.group, { borderColor: c.line }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.row, layout.row, pressed && { backgroundColor: c.pressed }]}
      >
        <View style={styles.fill}>
          <Text style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>{title}</Text>
          {!!detail && (
            <Text numberOfLines={2} style={[type.small, { color: c.muted }]}>
              {detail}
            </Text>
          )}
        </View>
        <Chevron open={open} vertical color={c.icon} />
      </Pressable>
      <Expand open={open} style={layout.content}>
        {children}
      </Expand>
    </View>
  );
}

const layout = StyleSheet.create({
  group: { borderTopWidth: StyleSheet.hairlineWidth },
  row: { minHeight: 48, gap: 12, paddingVertical: 8 },
  content: { gap: 16, paddingTop: 4, paddingBottom: 16 },
});
