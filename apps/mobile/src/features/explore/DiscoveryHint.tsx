import { useIsFocused } from "expo-router";
import { Text, View } from "react-native";
import { IconButton } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { dismissDiscoveryGuide, useGuide } from "./actions";
import { TipMenu } from "./TipMenu";

interface Props {
  stage: 1 | 2 | 3;
  text: string;
  hasTipMenu?: boolean;
}

export function DiscoveryHint({ stage, text, hasTipMenu }: Props) {
  const c = useColors();
  const focused = useIsFocused();
  const { active } = useGuide();

  if (!active || !focused) return null;

  return (
    <View style={[styles.row, { gap: 12, paddingVertical: 8, paddingRight: 4 }]}>
      <View accessible accessibilityLiveRegion="polite" style={{ flex: 1, gap: 4 }}>
        <Text style={[styles.meta, { color: c.accent }]}>Guide {stage} of 3</Text>
        <Text style={[styles.body, { color: c.text }]}>{text}</Text>
      </View>
      {!hasTipMenu && <TipMenu />}
      <IconButton icon="x-mark" label="Close guide" onPress={dismissDiscoveryGuide} />
    </View>
  );
}
