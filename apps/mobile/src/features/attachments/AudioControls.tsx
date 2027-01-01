import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Text, TurboModuleRegistry, View } from "react-native";
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Svg, { ClipPath, Defs, Path, Rect } from "react-native-svg";
import type { ui } from "@canopy/contracts";
import { videoClock } from "@canopy/ui/video-controls";
import { useMessageSwipeGestures } from "../../ui/MessageSwipe";
import { styles } from "../../ui/theme";
import { VideoButton, videoInk, type PlaybackGlyph } from "./VideoControlBar";

const AudioPlot = lazy(() => import("./AudioPlot"));
const plotAvailable = TurboModuleRegistry.get("RNCWebViewModule") !== null;
const labels = { play: "Play audio", pause: "Pause audio", replay: "Replay audio" };

function wavePath(width: number, peaks?: Uint8Array | null) {
  if (!peaks) return `M0 16H${width}`;
  const bars = Math.max(1, Math.floor(width / 4));
  let path = "";

  for (let i = 0; i < bars; i++) {
    const start = Math.floor((i * peaks.length) / bars);
    const end = Math.ceil(((i + 1) * peaks.length) / bars);
    const height = Math.max(1, Math.round((Math.max(...peaks.subarray(start, end)) * 14) / 255));
    path += `M${Math.round(((i + 0.5) * width) / bars)} ${16 - height}v${height * 2}`;
  }

  return path;
}

export function AudioControls({
  file,
  playback,
  waiting,
  time,
  duration,
  muted,
  onTogglePlayback,
  onSeek,
  onToggleMute,
}: {
  file: ui.Attachment;
  playback: PlaybackGlyph;
  waiting: boolean;
  time: number;
  duration: number;
  muted: boolean;
  onTogglePlayback: () => void;
  onSeek: (time: number) => void;
  onToggleMute: () => void;
}) {
  const [width, setWidth] = useState(0);
  const [preview, setPreview] = useState<number>();
  const [peaks, setPeaks] = useState<Uint8Array | null>();
  const unavailable = useCallback(() => setPeaks(null), []);
  const path = useMemo(() => wavePath(width, peaks), [width, peaks]);
  const enabled = duration > 0 && width > 0;

  const analyze =
    enabled &&
    peaks === undefined &&
    plotAvailable &&
    duration <= 600 &&
    file.sizeBytes > 0n &&
    file.sizeBytes <= 16n * 1024n ** 2n;

  const clamp = (seconds: number) => Math.max(0, Math.min(seconds, duration));
  const position = (x: number) => clamp((x / width) * duration);
  const current = preview ?? time;
  const x = enabled ? (clamp(current) / duration) * width : 0;
  const block = useMessageSwipeGestures();

  const drag = usePanGesture({
    enabled,
    block,
    runOnJS: true,
    activeOffsetX: [-5, 5],
    failOffsetY: [-10, 10],
    onUpdate: (event) => setPreview(position(event.x)),
    onDeactivate: (event) => {
      setPreview(undefined);

      if (!event.canceled) onSeek(position(event.x));
    },
  });

  const tap = useTapGesture({ enabled, runOnJS: true, onActivate: (event) => onSeek(position(event.x)) });
  const gesture = useCompetingGestures(drag, tap);

  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 4, backgroundColor: "#09090b" }}>
      <VideoButton icon={playback} label={labels[playback]} onPress={onTogglePlayback} />
      <GestureDetector gesture={gesture}>
        <View
          style={{ flex: 1 }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          accessible={enabled}
          accessibilityRole="adjustable"
          accessibilityLabel="Seek"
          accessibilityValue={{ text: `${videoClock(current)} of ${videoClock(duration)}` }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (enabled && (actionName === "increment" || actionName === "decrement"))
              onSeek(clamp(current + (actionName === "increment" ? 5 : -5)));
          }}
        >
          <Svg height={32} width="100%" pointerEvents="none">
            <Path d={path} stroke="#8993a3" strokeWidth={2} strokeLinecap="round" />
            <Defs>
              <ClipPath id="played">
                <Rect width={x} height={32} />
              </ClipPath>
            </Defs>
            <Path d={path} clipPath="url(#played)" stroke="#34d399" strokeWidth={2} strokeLinecap="round" />
            {enabled ? <Rect x={Math.min(x, width - 2)} width={2} height={32} fill={videoInk} /> : null}
          </Svg>
          <View style={styles.row}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.caption, { color: videoInk, flex: 1, fontVariant: ["tabular-nums"] }]}
            >
              {videoClock(current)} / {videoClock(duration)}
            </Text>
            <ActivityIndicator
              animating={waiting}
              accessible={waiting}
              size="small"
              accessibilityLabel="Buffering audio"
              color={videoInk}
            />
          </View>
        </View>
      </GestureDetector>
      <VideoButton
        icon={muted ? "muted" : "volume"}
        label={muted ? "Unmute audio" : "Mute audio"}
        onPress={onToggleMute}
      />
      {analyze ? (
        <Suspense fallback={null}>
          <AudioPlot file={file} onPeaks={setPeaks} onFailure={unavailable} />
        </Suspense>
      ) : null}
    </View>
  );
}
