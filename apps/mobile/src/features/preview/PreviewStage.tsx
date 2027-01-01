import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { Button } from "../../ui/Button";
import { useMotion } from "../../ui/motion";
import { styles, useColors } from "../../ui/theme";
import { useCopyText } from "../viewers/useCopyText";
import { PreviewCanvas } from "./PreviewCanvas";
import type { useAgentPreview } from "./useAgentPreview";

/** Loading, failure and live frames share one viewport; controls never depend on stream state. */
export function PreviewStage({
  preview,
  unavailable,
  allowed,
  failed,
  enabled,
  live,
  inspecting,
  chooseDevice,
}: {
  preview: ReturnType<typeof useAgentPreview>;
  unavailable: boolean;
  allowed: boolean;
  failed: boolean;
  enabled: boolean;
  live: boolean;
  inspecting: boolean;
  chooseDevice?: (() => void) | undefined;
}) {
  const c = useColors();

  if (allowed && !failed) {
    return (
      <PreviewCanvas
        frame={preview.frame}
        uri={preview.uri}
        enabled={live}
        inspecting={inspecting}
        input={preview.input}
        imageFailed={preview.imageFailed}
        onPaint={preview.painted}
      />
    );
  }

  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 20, gap: 12 }}>
      {allowed ? (
        <PreviewFailure detail={preview.detail} retry={preview.retry} chooseDevice={chooseDevice} />
      ) : (
        <Text style={[styles.overlay, { color: c.muted }]}>
          {unavailable
            ? "Reconnect this computer and device to open a live preview."
            : !enabled
              ? "Enable this tool in Settings → Agent tools. Then reopen Preview."
              : "Check this tool in Settings → Agent tools. Then reopen Preview."}
        </Text>
      )}
    </ScrollView>
  );
}

function PreviewFailure({
  detail,
  retry,
  chooseDevice,
}: {
  detail: string;
  retry: () => void;
  chooseDevice?: (() => void) | undefined;
}) {
  const c = useColors();
  const [details, setDetails] = useState(false);
  const { copy } = useCopyText(detail);

  return (
    <View style={{ gap: 12 }}>
      <Text style={[styles.overlay, { color: c.text }]}>Preview unavailable</Text>
      <Text style={[styles.overlay, { color: c.muted }]}>Check the connection and tool status, then retry.</Text>
      <Button title={chooseDevice ? "Choose a device" : "Retry preview"} onPress={chooseDevice ?? retry} />
      {detail && (
        <Button
          title={details ? "Hide details" : "Show details"}
          variant="ghost"
          onPress={() => setDetails(!details)}
        />
      )}
      {details && (
        <>
          <Text selectable style={[styles.overlayMeta, { color: c.muted }]}>
            {detail}
          </Text>
          <Button title="Copy details" variant="ghost" onPress={() => void copy()} />
        </>
      )}
    </View>
  );
}

export function PreviewStatus({
  unavailable,
  allowed,
  failed,
  live,
  frame,
  inspecting,
}: {
  unavailable: boolean;
  allowed: boolean;
  failed: boolean;
  live: boolean;
  frame: boolean;
  inspecting: boolean;
}) {
  const c = useColors();

  const status = unavailable
    ? "Offline"
    : !allowed
      ? "Not ready"
      : failed
        ? "Disconnected"
        : live
          ? frame
            ? inspecting
              ? "Inspecting"
              : "Live"
            : "Waiting"
          : "Connecting…";

  return (
    <Text
      accessibilityLiveRegion="polite"
      numberOfLines={1}
      style={[styles.overlayMeta, { maxWidth: 112, color: c.muted }]}
    >
      {status}
    </Text>
  );
}

export function PreviewNotice({ text }: { text: string }) {
  const c = useColors();
  const { rise } = useMotion();

  if (!text) return null;

  // An exit animation here can keep the native modal visible after its themed backdrop is removed.
  return (
    <Animated.View
      entering={rise.entering}
      pointerEvents="none"
      style={{
        position: "absolute",
        bottom: 8,
        left: 12,
        right: 12,
        alignItems: "center",
      }}
    >
      <Text
        accessibilityLiveRegion="polite"
        numberOfLines={2}
        style={[
          styles.overlayMeta,
          {
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 8,
            overflow: "hidden",
            color: c.text,
            backgroundColor: c.surface,
          },
        ]}
      >
        {text}
      </Text>
    </Animated.View>
  );
}
