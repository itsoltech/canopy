import type { ReactNode } from "react";
import { View } from "react-native";
import { useColors } from "../../ui/theme";

export function ChatCard({ children }: { children: ReactNode }) {
  const c = useColors();

  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: 16,
        padding: 16,
        gap: 12,
        backgroundColor: c.surface,
      }}
    >
      {children}
    </View>
  );
}
