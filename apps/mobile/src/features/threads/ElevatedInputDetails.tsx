import { Text } from "react-native";
import type { ElevatedInputPermission } from "@canopy/client-state/permission-request";
import { font, styles, useColors } from "../../ui/theme";

export function ElevatedInputDetails({ request }: { request: ElevatedInputPermission }) {
  const c = useColors();

  return (
    <Text selectable style={[styles.body, { color: c.body }]}>
      {request.before}
      <Text style={{ fontFamily: font.medium, color: c.text }}>{request.target}</Text>
      {request.after}
    </Text>
  );
}
