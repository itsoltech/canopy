import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { AgentPreviewInputSchema, type AgentPreviewInput } from "@canopy/contracts";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { styles, useColors } from "../../ui/theme";
import type { Point, Size } from "../attachments/image-zoom";
import type { FrameImage, PreviewFrame } from "./preview-session";
import { PreviewCursor } from "./PreviewCursor";
import { usePreviewGestures } from "./preview-gestures";
import { usePreviewZoom } from "./preview-zoom";

export function PreviewCanvas({
  frame,
  uri,
  enabled,
  inspecting,
  input,
  imageFailed,
  onPaint,
}: {
  frame?: PreviewFrame;
  uri?: string;
  enabled: boolean;
  inspecting: boolean;
  input: (value: AgentPreviewInput) => void;
  imageFailed: (frame: PreviewFrame) => void;
  onPaint: (image: FrameImage) => void;
}) {
  const c = useColors();

  if (uri && frame) {
    return (
      <PreviewImage
        key={`${frame.previewId}:${frame.firstFrameId}`}
        frame={frame}
        uri={uri}
        enabled={enabled}
        inspecting={inspecting}
        input={input}
        imageFailed={imageFailed}
        onPaint={onPaint}
      />
    );
  }

  return (
    <View style={{ flex: 1, justifyContent: "center", backgroundColor: c.well }}>
      <Text style={[styles.overlay, { color: c.muted, padding: 20, textAlign: "center" }]}>
        Waiting for the first live frame…
      </Text>
    </View>
  );
}

/** Local gestures only. No command channel is attached to a bot's picture. */
export function ReadOnlyPreviewImage({
  frame,
  uri,
  imageFailed,
}: {
  frame: PreviewFrame;
  uri: string;
  imageFailed: () => void;
}) {
  return <PreviewImage frame={frame} uri={uri} enabled inspecting imageFailed={imageFailed} />;
}

function PreviewImage({
  frame,
  uri,
  enabled,
  inspecting,
  input,
  imageFailed,
  onPaint,
}: {
  frame: PreviewFrame;
  uri: string;
  enabled: boolean;
  inspecting: boolean;
  input?: (value: AgentPreviewInput) => void;
  imageFailed: (frame: PreviewFrame) => void;
  onPaint?: (image: FrameImage) => void;
}) {
  const c = useColors();
  const { displayed, loading, failed, loaded, rejected } = useFramePresentation(frame, uri, imageFailed);
  const painted = displayed?.uri === uri ? frame : displayed?.frame;
  useLayoutEffect(() => {
    if (displayed && painted) onPaint?.({ uri: displayed.uri, frame: painted });
  }, [displayed, painted, onPaint]);

  const [fitted, setFitted] = useState<Size>({ width: 0, height: 0 });
  const control = enabled && !failed && painted?.width === frame.width && painted.height === frame.height;
  const model = usePreviewZoom(painted?.width ?? frame.width, painted?.height ?? frame.height);
  const { geometry, read, viewport, adjust } = model;
  const remote = useRef<typeof input | undefined>(undefined);

  useLayoutEffect(() => {
    remote.current = control && !inspecting ? input : undefined;

    return () => {
      remote.current = undefined;
    };
  }, [control, inspecting, input]);

  const sendPointer = useCallback((from: Point, to: Point, drag: boolean) => {
    const send = remote.current;

    if (!send) return;
    send(create(AgentPreviewInputSchema, { kind: "pointer-down", ...from, button: 0, buttons: 1 }));

    if (drag) send(create(AgentPreviewInputSchema, { kind: "pointer-move", ...to, buttons: 1 }));
    send(create(AgentPreviewInputSchema, { kind: "pointer-up", ...to, button: 0 }));
  }, []);

  const gesture = usePreviewGestures(model, control, inspecting, sendPointer);

  const imageStyle = useAnimatedStyle(() => {
    const { scale, offset } = read();

    return { ...geometry.get().fitted, transform: [{ translateX: offset.x }, { translateY: offset.y }, { scale }] };
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={input ? "Live preview" : "App preview"}
        accessibilityHint={
          !input
            ? "Adjust to zoom. Touches only change your view."
            : inspecting
              ? "Adjust to zoom. Choose Control app to send touch input."
              : "Adjust to zoom. Touches with one finger control the app."
        }
        accessibilityActions={[
          { name: "increment", label: "Zoom in" },
          { name: "decrement", label: "Zoom out" },
          { name: "reset", label: "Reset zoom" },
        ]}
        onAccessibilityAction={({ nativeEvent }) => scheduleOnUI(adjust, nativeEvent.actionName)}
        onLayout={({ nativeEvent: { layout } }) => viewport.set({ width: layout.width, height: layout.height })}
        style={{
          flex: 1,
          minHeight: 0,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          backgroundColor: c.well,
        }}
      >
        <Animated.View
          pointerEvents="none"
          onLayout={({ nativeEvent: { layout } }) => setFitted({ width: layout.width, height: layout.height })}
          style={[imageStyle, { overflow: "hidden" }]}
        >
          {[displayed, loading].map((image) =>
            image ? (
              <Image
                key={String(image.frame.frameId)}
                source={{ uri: image.uri }}
                resizeMode="contain"
                fadeDuration={0}
                onLoad={() => loaded(image)}
                onError={() => rejected(image)}
                style={[
                  StyleSheet.absoluteFill,
                  { width: "100%", height: "100%", opacity: image === displayed ? 1 : 0 },
                ]}
              />
            ) : null,
          )}
          {painted?.mode === "screenshots" && fitted.width > 0 && fitted.height > 0 && (
            <PreviewCursor cursor={painted.cursor} width={fitted.width} height={fitted.height} />
          )}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** Keep the painted native Image mounted while a second one loads. New arrivals replace only the waiting candidate. */
function useFramePresentation(frame: PreviewFrame, uri: string, imageFailed: (frame: PreviewFrame) => void) {
  const [displayed, setDisplayed] = useState<FrameImage>();
  const [loading, setLoading] = useState<FrameImage | undefined>(() => ({ frame, uri }));
  const [failed, setFailed] = useState<{ id: bigint; count: number }>();

  if (failed && displayed?.uri === uri) setFailed(undefined);

  if (!loading && frame.frameId !== failed?.id && displayed?.uri !== uri) setLoading({ frame, uri });

  function loaded(image: FrameImage) {
    if (image !== loading) return;

    if (displayed?.uri !== uri) setDisplayed(image);
    setLoading(undefined);
    setFailed(undefined);
  }

  function rejected(image: FrameImage) {
    if (image !== loading) return;
    setLoading(undefined);
    const count = (failed?.count ?? 0) + 1;
    setFailed({ id: image.frame.frameId, count });

    if ((!displayed && image.frame === frame) || count >= 3) imageFailed(image.frame);
  }

  return { displayed, loading, failed, loaded, rejected };
}
