import { StyleSheet, Text, View } from "react-native";
import { IconButton } from "../../ui/Button";
import { styles, useColors, useTypography } from "../../ui/theme";

interface Props {
  label: string;
  previous?: () => void;
  next?: () => void;
}

export function Pager({ label, previous, next }: Props) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={styles.row}>
      <IconButton
        icon="chevron-left"
        label="Previous page"
        style={layout.touch}
        disabled={!previous}
        onPress={() => previous?.()}
      />
      <Text accessibilityLiveRegion="polite" style={[styles.fill, type.small, layout.label, { color: c.soft }]}>
        {label}
      </Text>
      <IconButton
        icon="chevron-right"
        label="Next page"
        style={layout.touch}
        disabled={!next}
        onPress={() => next?.()}
      />
    </View>
  );
}

const layout = StyleSheet.create({
  touch: { width: 48, height: 48 },
  label: { textAlign: "center", fontVariant: ["tabular-nums"] },
});
