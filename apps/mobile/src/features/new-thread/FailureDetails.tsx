import { useState } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Button } from "../../ui/Button";
import { useColors, useTypography } from "../../ui/theme";
import { useCopyText } from "../viewers/useCopyText";

export function FailureDetails({ detail, style }: { detail: string; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const type = useTypography();
  const [expanded, setExpanded] = useState(false);
  const { copy } = useCopyText(detail);

  return (
    <View style={[{ gap: 4 }, style]}>
      <Button
        title={expanded ? "Hide details" : "Show details"}
        variant="text"
        size="sm"
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && (
        <>
          <Text selectable style={[type.meta, { color: c.muted }]}>
            {detail}
          </Text>
          <Button title="Copy details" variant="text" size="sm" onPress={() => void copy()} />
        </>
      )}
    </View>
  );
}
