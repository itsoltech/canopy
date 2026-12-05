import { Text, type StyleProp, type TextStyle } from "react-native";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { styles, useColors } from "../../ui/theme";
import { useClock } from "../settings/display";

export function MessageTime({
  at,
  completed = false,
  style,
}: {
  at?: Timestamp | undefined;
  completed?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const c = useColors();
  const clock = useClock();

  if (!at) return null;

  return (
    <Text style={[styles.meta, { color: c.muted, fontVariant: ["tabular-nums"] }, style]}>
      {completed ? "Completed " : ""}
      {clock.messageTime(timestampDate(at))}
    </Text>
  );
}
