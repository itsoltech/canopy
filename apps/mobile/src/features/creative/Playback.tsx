import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { useEvent, useEventListener } from "expo";
import { useFocusEffect } from "expo-router";
import { useVideoPlayer, VideoView, type VideoPlayer } from "expo-video";
import type { CreativeSelection } from "@canopy/domain/creative-preview";
import { videoClock } from "@canopy/ui/video-controls";
import { Button, IconButton } from "../../ui/Button";
import { styles, useColors } from "../../ui/theme";
import { VideoGlyph } from "../attachments/VideoControlBar";
import type { Cut, Position } from "./usePreview";

// These native properties are commands on the decoder, independent of React state.
function seekPlayer(player: VideoPlayer, time: number) {
  player.currentTime = time;
}

function toggleMute(player: VideoPlayer) {
  player.muted = !player.muted;
}

export function usePlayback({ uri, preview, start }: Cut, remember: (at: Position) => void) {
  const { from, to, fps } = preview;
  const [frame, setFrame] = useState(start.frame);
  const [selection, setSelection] = useState(start.selection);
  const [repeat, setRepeat] = useState(false);
  const [ended, setEnded] = useState(false);
  const playing = useRef(false);

  const player = useVideoPlayer({ uri, contentType: "progressive", useCaching: false }, (video) => {
    video.staysActiveInBackground = false;
    video.showNowPlayingNotification = false;
    video.bufferOptions = { preferredForwardBufferDuration: 5 };
    video.timeUpdateEventInterval = 1 / Math.min(fps, 24);
  });

  const { status } = useEvent(player, "statusChange", { status: player.status });
  const { muted } = useEvent(player, "mutedChange", { muted: player.muted });
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const loop = repeat && selection;

  const pause = useCallback(() => {
    playing.current = false;
    player.pause();
  }, [player]);

  useFocusEffect(useCallback(() => pause, [pause]));
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") pause();
    });

    return () => listener.remove();
  }, [pause]);

  const move = useCallback(
    (target: number) => {
      const next = Math.max(from, Math.min(to - 1, target));
      setEnded(false);
      setFrame(next);
      // Seek inside the frame so rounding to native milliseconds cannot land on the previous one.
      seekPlayer(player, next === from ? 0 : (next - from + 0.1) / fps);
    },
    [player, from, to, fps],
  );

  const seek = useCallback(
    (target: number) => {
      pause();
      move(target);
    },
    [pause, move],
  );

  const select = useCallback(
    (range?: CreativeSelection) => {
      setSelection(range);

      if (range) seek(range.from);
      else setRepeat(false);
    },
    [seek],
  );

  // Android reports idle after playToEnd. Seeking must stay available for replay.
  const ready = status === "readyToPlay" || (ended && status === "idle");
  const applied = useRef<Position | null>(null);

  const applyStart = useEffectEvent((at: Position) => {
    setSelection(at.selection);

    if (!at.selection) setRepeat(false);
    seek(at.frame);
  });

  useEffect(() => {
    if (ready && applied.current !== start) {
      applied.current = start;
      applyStart(start);
    }
  }, [start, ready]);

  useEffect(() => {
    remember({ frame, selection });
  }, [remember, frame, selection]);

  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    if (!playing.current || !Number.isFinite(currentTime)) return;
    const next = Math.max(from, from + Math.floor(currentTime * fps));

    if (loop && next >= loop.to) return move(loop.from);
    setFrame(Math.min(next, to - 1));
  });

  useEventListener(player, "playToEnd", () => {
    if (!playing.current) return;

    if (loop) {
      move(loop.from);
      player.play();
    } else {
      pause();
      setEnded(true);
      setFrame(to - 1);
    }
  });

  function toggle() {
    if (isPlaying || playing.current) return pause();

    if (loop && (ended || frame < loop.from || frame >= loop.to)) move(loop.from);
    else if (ended) move(from);
    playing.current = true;
    player.play();
  }

  return { player, status, ready, muted, isPlaying, frame, selection, loop, setRepeat, toggle, select, seek, pause };
}

type PlaybackState = ReturnType<typeof usePlayback>;

export function Playback({ video, cut, retry }: { video: PlaybackState; cut: Cut; retry: () => void }) {
  const { from, to, fps } = cut.preview;
  const { player, status, frame, muted, selection, isPlaying, toggle, seek } = video;
  const c = useColors();
  const { ready } = video;
  const label = isPlaying ? "Pause video" : "Play video";

  return (
    <View style={layout.fill}>
      <View style={[layout.fill, { backgroundColor: c.well }]}>
        {status === "error" ? (
          <View style={layout.center}>
            <Text accessibilityRole="alert" style={[styles.body, { color: c.text }]}>
              Could not play this version.
            </Text>
            <Button title="Retry" size="sm" onPress={retry} />
          </View>
        ) : (
          <>
            <VideoView
              player={player}
              nativeControls={false}
              surfaceType="textureView"
              fullscreenOptions={{ enable: false }}
              allowsPictureInPicture={false}
              contentFit="contain"
              style={StyleSheet.absoluteFill}
            />
            <Pressable accessible={false} disabled={!ready} onPress={toggle} style={StyleSheet.absoluteFill} />
            {!ready && (
              <ActivityIndicator style={StyleSheet.absoluteFill} accessibilityLabel="Loading video" color={c.muted} />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={muted ? "Unmute video" : "Mute video"}
              style={layout.sound}
              onPress={() => {
                toggleMute(player);
              }}
            >
              <VideoGlyph name={muted ? "muted" : "volume"} />
            </Pressable>
          </>
        )}
      </View>
      <View style={layout.controls}>
        <IconButton
          icon="chevron-left"
          label="Show previous frame"
          disabled={!ready || frame <= from}
          onPress={() => seek(frame - 1)}
        />
        <IconButton
          icon={isPlaying ? "pause" : "play"}
          label={label}
          disabled={!ready}
          variant="secondary"
          onPress={toggle}
        />
        <IconButton
          icon="chevron-right"
          label="Show next frame"
          disabled={!ready || frame >= to - 1}
          onPress={() => seek(frame + 1)}
        />
        <Text numberOfLines={2} adjustsFontSizeToFit style={[styles.meta, layout.time, { color: c.text }]}>
          {videoClock(frame / fps)} / {videoClock(to / fps)}
        </Text>
        <IconButton
          icon="repeat"
          label={video.loop ? "Stop looping" : "Loop selection"}
          color={video.loop ? c.accent : c.text}
          disabled={!selection}
          onPress={() => video.setRepeat(!video.loop)}
        />
      </View>
    </View>
  );
}

const layout = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  controls: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6, minHeight: 44 },
  time: { flex: 1, maxHeight: 44, textAlign: "center", fontVariant: ["tabular-nums"] },
  sound: {
    position: "absolute",
    bottom: 8,
    right: 8,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#0009",
  },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8 },
});
