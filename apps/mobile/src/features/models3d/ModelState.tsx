import { ActivityIndicator, Text } from "react-native";
import { useColors, styles } from "../../ui/theme";

export function ModelState({ error }: { error?: string }) {
  const c = useColors();

  return error ? (
    <Text accessibilityRole="alert" style={[styles.body, { color: c.muted, padding: 16 }]}>
      {error}
    </Text>
  ) : (
    <ActivityIndicator accessibilityLabel="Opening the 3D model" color={c.muted} style={{ padding: 16 }} />
  );
}
