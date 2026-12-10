import type { ReactNode } from "react";
import { View } from "react-native";
import { useColors } from "../../ui/theme";
import { activityHeader } from "./activity-header";

/** Insets the surface while its disclosure keeps the full touch area. */
export function ActivitySurface({ children, subtle = false }: { children: ReactNode; subtle?: boolean }) {
  const c = useColors();
  const borderColor = subtle ? c.rule : c.ring;
  const backgroundColor = subtle ? (c.dark ? "#ffffff06" : "#09090b03") : c.well;

  return (
    <View style={activityHeader.compact}>
      <View pointerEvents="none" style={[activityHeader.compactSurface, { borderColor, backgroundColor }]} />
      {children}
    </View>
  );
}
