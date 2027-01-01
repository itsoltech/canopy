import { Text, View } from "react-native";
import { quoteIcons } from "@canopy/client-state/playful";
import { Icon } from "../../ui/Icon";
import { font, styles, useColors } from "../../ui/theme";

export function PlayfulQuote({
  kind,
  text,
  wrap = false,
}: {
  kind: keyof typeof quoteIcons;
  text: string;
  wrap?: boolean;
}) {
  const c = useColors();

  return (
    <View pointerEvents="none" style={[styles.row, { gap: 4, flexShrink: 1 }]}>
      <Icon name={quoteIcons[kind]} size={14} color={c.muted} />
      <Text
        numberOfLines={wrap ? 2 : 1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        maxFontSizeMultiplier={1.1}
        style={[styles.caption, { color: c.muted, fontFamily: font.regularItalic, flexShrink: 1 }]}
      >
        “{text}”
      </Text>
    </View>
  );
}
