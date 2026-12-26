import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, StyleSheet, View } from "react-native";
import { useEvent, useEventListener } from "expo";
import { useFocusEffect } from "expo-router";
import { useVideoPlayer, VideoView, type VideoSize } from "expo-video";
import type { ui } from "@canopy/contracts";
import { VIDEO_CONTROLS_IDLE_MS } from "@canopy/ui/video-controls";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { motion, useTween } from "../../ui/motion";
import { VideoControlBar, VideoGlyph, videoInk, type PlaybackGlyph } from "./VideoControlBar";
import { AudioControls } from "./AudioControls";
import { VideoPoster } from "./VideoPoster";
import { videoFrame } from "./video-frame";

export function VideoSurface({
  uri,
  file,
  audio,
  autoPlay,
  expanded,
  bounds,
  posterRatio,
  onPosterRatio,
  onExpandedChange,
  onError,
}: {
  uri: string;
  file: ui.Attachment;
  audio: boolean;
  autoPlay: boolean;
  expanded: boolean;
  bounds: VideoSize;
  posterRatio: number | undefined;
  onPosterRatio: (ratio: number) => void;
  onExpandedChange?: ((expanded: boolean) => void) | undefined;
  onError: () => void;
}) {
  const video = useVideoPlayback(uri, (file.durationMs ?? 0) / 1000, onError, audio, autoPlay);
  const controls = useVideoControls(!audio && video.isPlaying);
  const [showPoster, setShowPoster] = useState(!autoPlay);

  function togglePlayback() {
    setShowPoster(false);
    video.togglePlayback();
    controls.wake();
  }

  if (audio)
    return (
      <AudioControls
        file={file}
        playback={video.playback}
        waiting={video.waiting}
        time={video.time}
        duration={video.duration}
        muted={video.muted}
        onTogglePlayback={video.togglePlayback}
        onSeek={video.seek}
        onToggleMute={() => {
          video.player.muted = !video.player.muted;
        }}
      />
    );

  const frame = expanded ? bounds : videoFrame(bounds, video.size, posterRatio);

  const bar = (
    <VideoControlBar
      playback={video.playback}
      time={video.time}
      duration={video.duration}
      buffered={video.buffered}
      muted={video.muted}
      expanded={expanded}
      compact={frame.width < 264}
      captions={video.captions}
      onFocusChange={controls.setFocused}
      onScrubbingChange={controls.setScrubbing}
      onTogglePlayback={togglePlayback}
      onSeek={(next) => {
        setShowPoster(false);
        video.seek(next);
        controls.wake();
      }}
      onToggleMute={() => {
        video.player.muted = !video.player.muted;
        controls.wake();
      }}
      onToggleExpanded={() => {
        onExpandedChange?.(!expanded);
        controls.wake();
      }}
      onToggleCaptions={() => {
        video.toggleCaptions();
        controls.wake();
      }}
    />
  );

  return (
    <View style={[layout.frame, expanded ? StyleSheet.absoluteFill : [layout.preview, frame]]}>
      <VideoView
        player={video.player}
        nativeControls={false}
        fullscreenOptions={{ enable: false }}
        allowsPictureInPicture={false}
        surfaceType="textureView"
        contentFit="contain"
        style={StyleSheet.absoluteFill}
      />
      {showPoster ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <VideoPoster file={file} showPlay={false} onRatio={onPosterRatio} />
        </View>
      ) : null}
      <Pressable
        accessible={false}
        importantForAccessibility="no"
        onPress={controls.shown ? togglePlayback : controls.wake}
        style={[layout.surface, frame.height < 220 && layout.shortSurface]}
      >
        <PlaybackBadge waiting={video.waiting} playback={video.playback} height={frame.height} />
      </Pressable>
      <Animated.View
        pointerEvents={controls.shown ? "box-none" : "none"}
        accessibilityElementsHidden={!controls.shown}
        importantForAccessibility={controls.shown ? "auto" : "no-hide-descendants"}
        style={[layout.overlay, controls.opacity]}
      >
        {bar}
      </Animated.View>
    </View>
  );
}

function PlaybackBadge({ waiting, playback, height }: { waiting: boolean; playback: PlaybackGlyph; height: number }) {
  if (waiting)
    return (
      <View style={[layout.badge, layout.spinner]}>
        <ActivityIndicator color={videoInk} accessibilityLabel="Buffering video" />
      </View>
    );

  if (playback === "pause" || height < 160) return null;

  return (
    <View style={layout.badge}>
      <VideoGlyph name={playback} size={28} />
    </View>
  );
}

function useVideoPlayback(
  uri: string,
  fallbackDuration: number,
  onError: () => void,
  audio: boolean,
  autoPlay: boolean,
) {
  const player = useVideoPlayer({ uri, contentType: "progressive", useCaching: false }, (value) => {
    value.muted = !audio;
    value.staysActiveInBackground = false;
    value.showNowPlayingNotification = false;
    value.bufferOptions = { preferredForwardBufferDuration: 5 };
    value.timeUpdateEventInterval = 0.2;
  });

  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  const { muted } = useEvent(player, "mutedChange", { muted: player.muted });
  const source = useEvent(player, "sourceLoad");
  const { videoTrack } = useEvent(player, "videoTrackChange", { videoTrack: player.videoTrack });
  const nativeDuration = source?.duration ?? player.duration;
  const duration = Number.isFinite(nativeDuration) && nativeDuration > 0 ? nativeDuration : fallbackDuration;

  const { availableSubtitleTracks } = useEvent(player, "availableSubtitleTracksChange", {
    availableSubtitleTracks: player.availableSubtitleTracks,
  });

  const { subtitleTrack } = useEvent(player, "subtitleTrackChange", { subtitleTrack: player.subtitleTrack });
  const firstSubtitle = availableSubtitleTracks[0];
  const [playRequested, setPlayRequested] = useState(false);
  const [ended, setEnded] = useState(false);
  const [progress, setProgress] = useState({ time: 0, buffered: 0 });

  const pause = useCallback(() => {
    player.pause();
    setPlayRequested(false);
  }, [player]);

  useEffect(() => {
    if (autoPlay && AppState.currentState === "active") {
      setPlayRequested(true);
      player.play();
    }
  }, [autoPlay, player]);

  useFocusEffect(useCallback(() => pause, [pause]));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") pause();
    });

    return () => subscription.remove();
  }, [pause]);

  useEffect(() => {
    if (status === "error") onError();
  }, [status, onError]);

  useEventListener(player, "timeUpdate", ({ currentTime, bufferedPosition }) =>
    setProgress({ time: currentTime, buffered: bufferedPosition }),
  );

  useEventListener(player, "playToEnd", () => {
    pause();
    setEnded(true);
  });

  function togglePlayback() {
    if (playRequested) {
      pause();

      return;
    }

    setPlayRequested(true);

    if (ended) {
      setEnded(false);
      setProgress((value) => ({ ...value, time: 0 }));
      player.replay();
    } else player.play();
  }

  function seek(time: number) {
    player.currentTime = time;
    setProgress((value) => ({ ...value, time }));
    setEnded(false);
  }

  function toggleCaptions() {
    if (firstSubtitle) player.subtitleTrack = player.subtitleTrack ? null : firstSubtitle;
  }

  const playback: PlaybackGlyph = playRequested ? "pause" : ended ? "replay" : "play";

  return {
    player,
    size: videoTrack?.size ?? source?.availableVideoTracks[0]?.size,
    isPlaying,
    playback,
    waiting: playRequested && status === "loading",
    time: ended && duration > 0 ? duration : progress.time,
    duration,
    buffered: progress.buffered,
    muted,
    captions: firstSubtitle ? Boolean(subtitleTrack) : undefined,
    togglePlayback,
    seek,
    toggleCaptions,
  };
}

function useVideoControls(isPlaying: boolean) {
  const [screenReader, setScreenReader] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [focused, setFocused] = useState(false);
  const [awake, setAwake] = useState(true);
  const [interaction, setInteraction] = useState(0);
  const keepVisible = !isPlaying || scrubbing || focused || screenReader;
  const shown = awake || keepVisible;
  const alpha = useTween(shown ? 1 : 0, { duration: motion.fast });
  const opacity = useAnimatedStyle(() => ({ opacity: alpha.get() }));

  useEffect(() => {
    let active = true;
    const reader = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReader);

    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (active) setScreenReader(enabled);
    });

    return () => {
      active = false;
      reader.remove();
    };
  }, []);

  useEffect(() => {
    if (keepVisible || !awake) return;

    const timeout = setTimeout(() => setAwake(false), VIDEO_CONTROLS_IDLE_MS);

    return () => clearTimeout(timeout);
  }, [awake, interaction, keepVisible]);

  function wake() {
    setAwake(true);
    setInteraction((value) => value + 1);
  }

  return { shown, opacity, wake, setScrubbing, setFocused };
}

const layout = StyleSheet.create({
  frame: { backgroundColor: "#09090b" },
  preview: { borderRadius: 8, overflow: "hidden" },
  shortSurface: { paddingBottom: 92 },
  surface: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 24,
  },
  badge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
    borderColor: "#ffffff29",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#09090bbd",
  },
  spinner: { width: 48, height: 48 },
  overlay: { position: "absolute", left: 0, right: 0, bottom: 0 },
});
