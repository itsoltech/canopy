import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Button } from "../../ui/Button";
import { styles, useColors } from "../../ui/theme";
import { VideoPoster } from "./VideoPoster";
import { VideoSurface } from "./VideoSurface";
import { videoFrame } from "./video-frame";
import { openVideoStream } from "./video-stream";

export function NativeVideo({
  file,
  audio,
  autoPlay = false,
  expanded,
  onExpandedChange,
}: {
  file: ui.Attachment;
  audio: boolean;
  autoPlay?: boolean;
  expanded: boolean;
  onExpandedChange?: ((expanded: boolean) => void) | undefined;
}) {
  const { client } = useSession();
  const c = useColors();
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [posterRatio, setPosterRatio] = useState<number>();

  const [uri, setUri] = useState("");
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  const failed = useCallback(() => {
    setError(true);
    onExpandedChange?.(false);
  }, [onExpandedChange]);

  useEffect(() => {
    const controller = new AbortController();
    setUri("");
    setError(false);

    const streamFailed = () => {
      if (!controller.signal.aborted) failed();
    };

    if (client)
      void openVideoStream(client.api, file.id, controller.signal, streamFailed)
        .then((stream) => {
          if (!controller.signal.aborted) setUri(stream.uri);
        })
        .catch(streamFailed);

    return () => controller.abort();
  }, [client, failed, file.id, retry]);

  return (
    <View style={[layout.container, !audio && layout.fill]}>
      <View
        style={audio ? layout.rounded : layout.stage}
        onLayout={audio ? undefined : ({ nativeEvent: { layout } }) => setBounds(layout)}
      >
        {uri && !error ? (
          <VideoSurface
            key={uri}
            uri={uri}
            file={file}
            audio={audio}
            autoPlay={autoPlay}
            expanded={expanded}
            bounds={bounds}
            posterRatio={posterRatio}
            onPosterRatio={setPosterRatio}
            onExpandedChange={onExpandedChange}
            onError={failed}
          />
        ) : audio ? null : (
          <View style={[layout.rounded, videoFrame(bounds, undefined, posterRatio)]}>
            <VideoPoster file={file} showPlay={false} onRatio={setPosterRatio} />
          </View>
        )}
      </View>
      {error ? (
        <>
          <Text accessibilityRole="alert" style={[styles.body, { color: c.danger }]}>
            Could not play this {audio ? "audio" : "video"}. Retry or open the file in another app.
          </Text>
          <Button title="Retry" onPress={() => setRetry((value) => value + 1)} />
        </>
      ) : !uri ? (
        <Text style={[styles.body, { color: c.muted }]}>Loading {audio ? "audio" : "video"}…</Text>
      ) : null}
    </View>
  );
}

const layout = StyleSheet.create({
  container: { gap: 12 },
  fill: { flex: 1 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  rounded: { borderRadius: 8, overflow: "hidden" },
});
