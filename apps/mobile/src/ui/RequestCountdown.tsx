import { Text, type StyleProp, type TextStyle } from "react-native";
import { timestampMs, type Timestamp } from "@bufbuild/protobuf/wkt";
import { styles, useColors } from "./theme";
import { useTimeLabel } from "./time";

export const requestCountdownWidth = 112;

/**
 * Time left to answer a request with a known deadline, as on the web: "Expires in 1:45" (or "in 20 hours"), amber
 * in the last 25 s,
 * "Expiring…" at zero until the gateway marks the request expired (the gateway decides, never this clock).
 * Ticks from the phone's clock once a second. The line keeps its size, so nothing moves when it changes.
 */
/** Minutes and seconds within the last hour; whole hours before that (a parked card waits up to a day). */
function countdownText(seconds: number) {
  if (seconds <= 0) return "Expiring…";

  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600);

    return `Expires in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  }

  return `Expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function RequestCountdown({
  expiresAt,
  pending,
  style,
}: {
  expiresAt: Timestamp | undefined;
  pending: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const c = useColors();
  const deadline = expiresAt ? timestampMs(expiresAt) : undefined;
  const active = deadline !== undefined && pending;

  // Encode both label and warning threshold in one subscribed string so coarse hour labels never re-render at 1 Hz.
  const state = useTimeLabel((now) => {
    if (deadline === undefined) return "";
    const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));

    return `${seconds <= 25 ? "!" : ""}${countdownText(seconds)}`;
  }, active);

  if (!expiresAt) return null;
  const warning = state.startsWith("!");
  const label = warning ? state.slice(1) : state;

  return (
    <Text
      // Seconds never announce over what a screen reader is reading.
      accessibilityLiveRegion="none"
      numberOfLines={1}
      style={[
        styles.caption,
        {
          minWidth: requestCountdownWidth,
          minHeight: 20,
          textAlign: "right",
          fontVariant: ["tabular-nums"],
          color: warning ? c.warning : c.muted,
        },
        style,
      ]}
    >
      {active ? label : ""}
    </Text>
  );
}
