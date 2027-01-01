import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import type { RTCPeerConnection } from "react-native-webrtc";
import { useAppActive } from "../../ui/active";
import { useForegroundInterval } from "../../ui/interval";
import { motion, useReducedMotion } from "../../ui/motion";

const sampleIntervalMs = 125;
const micColors = ["#00c8b3", "#00bfea", "#4783ff"] as const;
const replyColors = ["#886bff", "#b35bff", "#f062bc"] as const;
const quietColors = ["#8594a7", "#8594a7", "#8594a7"] as const;
const bothColors = [micColors[0], replyColors[0], "#c85bf8"] as const;

type Colors = readonly [string, string, string];

const silence = { mic: 0, reply: 0 };
const still = { level: 0, phase: 0 };

type Wave = SharedValue<typeof still>;

// Only the microphone and the received track. Outbound RTP would count the microphone twice.
async function readLevels(peer: RTCPeerConnection) {
  const stats: Map<string, { type: string; audioLevel?: number }> = await peer.getStats();
  const levels = { ...silence };

  for (const stat of stats.values()) {
    if (!stat.audioLevel || stat.audioLevel < 0.015) continue;
    const value = Math.min(1, Math.sqrt(stat.audioLevel) * 1.6);

    if (stat.type === "media-source") levels.mic = value;

    if (stat.type === "inbound-rtp") levels.reply = value;
  }

  return levels;
}

// The level follows speech quickly and falls away more slowly between syllables.
// Time drives the wave even when WebRTC reports the same level twice.
function advance(wave: Wave, target: number, elapsed: number) {
  "worklet";
  const previous = wave.get();

  if (!target && !previous.level) return;
  const responseMs = target > previous.level ? 50 : 100;
  const level = target + (previous.level - target) * Math.exp(-elapsed / responseMs);
  const phase = (previous.phase + elapsed / motion.medium) % (2 * Math.PI);
  wave.set(level < 0.01 ? still : { level, phase });
}

function useChannel(enabled: boolean, reduced: boolean) {
  const wave = useSharedValue(still);
  const target = useSharedValue(0);
  const lastSound = useRef(-Infinity);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!enabled) lastSound.current = -Infinity;

    if (!enabled || reduced || !speaking) {
      target.set(0);
      wave.set(still);
    }
  }, [enabled, reduced, speaking, target, wave]);

  function sample(level: number) {
    const now = performance.now();

    // Hold the label and frame clock across short gaps while the actual signal decays.
    if (enabled && level) lastSound.current = now;
    const audible = enabled && now - lastSound.current < motion.medium;

    if (enabled && !reduced && (speaking || audible)) target.set(level);

    if (audible !== speaking) setSpeaking(audible);
  }

  return { wave, target, speaking: enabled && speaking, sample };
}

export function useVoiceLevels(peer: RTCPeerConnection | undefined, muted: boolean) {
  const reduced = useReducedMotion();
  const enabled = useAppActive() && Boolean(peer);
  const reading = useRef(false);
  const { wave: mic, target: input, speaking: local, sample: sampleMic } = useChannel(enabled && !muted, reduced);
  const { wave: reply, target: output, speaking: remote, sample: sampleReply } = useChannel(enabled, reduced);

  const frames = useFrameCallback(
    useCallback(
      ({ timeSincePreviousFrame }) => {
        "worklet";
        const elapsed = Math.min(timeSincePreviousFrame ?? 16, 50);
        advance(mic, input.get(), elapsed);
        advance(reply, output.get(), elapsed);
      },
      [mic, reply, input, output],
    ),
    false,
  );

  useEffect(() => {
    frames.setActive(!reduced && (local || remote));
  }, [frames, reduced, local, remote]);

  // A read can finish after muting, switching peers or leaving the call.
  const receive = useRef<(source: RTCPeerConnection, levels: typeof silence) => void>(undefined);

  useLayoutEffect(() => {
    receive.current = (source, levels) => {
      if (source !== peer || source.connectionState === "closed") return;
      sampleMic(levels.mic);
      sampleReply(levels.reply);
    };

    return () => {
      receive.current = undefined;
    };
  });

  useForegroundInterval(
    () => {
      if (!peer || reading.current) return;
      reading.current = true;
      void readLevels(peer)
        .catch(() => silence)
        .then((levels) => receive.current?.(peer, levels))
        .finally(() => {
          reading.current = false;
        });
    },
    reduced ? sampleIntervalMs * 2 : sampleIntervalMs,
    Boolean(peer),
  );

  const colors = remote ? (local ? bothColors : replyColors) : muted ? quietColors : micColors;
  const speaker = remote ? (local ? "Both" : "Codex") : local ? "You" : muted ? "Mic muted" : "Listening";

  return { mic, reply, colors, speaker, reduced };
}

type Levels = ReturnType<typeof useVoiceLevels>;

function Tint({ id, colors, fade = false }: { id: string; colors: Colors; fade?: boolean }) {
  return (
    <LinearGradient id={id} x1="0%" y1="0%" x2="100%" y2="0%">
      <Stop offset="0" stopColor={colors[0]} stopOpacity={fade ? 0 : 1} />
      <Stop offset="0.18" stopColor={colors[0]} />
      <Stop offset="0.5" stopColor={colors[1]} />
      <Stop offset="0.82" stopColor={colors[2]} />
      <Stop offset="1" stopColor={colors[2]} stopOpacity={fade ? 0 : 1} />
    </LinearGradient>
  );
}

export function VoiceGlow({ colors, mic, reply, width, height }: Levels & { width: number; height: number }) {
  const glow = useAnimatedStyle(() => ({ opacity: 0.52 + Math.max(mic.get().level, reply.get().level) * 0.48 }));

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, glow]}>
      <Svg width="100%" height="100%">
        <Defs>
          <Tint id="glow" colors={colors} />
        </Defs>
        <Rect
          width={width}
          height={height}
          rx={16}
          fill="url(#glow)"
          fillOpacity={0.12}
          stroke="url(#glow)"
          strokeWidth={2.5}
        />
      </Svg>
    </Animated.View>
  );
}

const AnimatedPath = Animated.createAnimatedComponent(Path);

// Join adjacent samples at their midpoints so the curve keeps a continuous tangent.
// The return contour travels in the opposite direction and closes the translucent ribbon.
function contour(height: number, phase: number, back: boolean) {
  "worklet";
  let path = "";
  let previous = 22;
  let x = back ? 120 : 0;
  const step = back ? -6 : 6;

  for (let i = 1; i <= 20; i++) {
    const t = i / 10 - 1;
    const taper = (1 - t * t) ** 2;
    const y = 22 + height * taper * Math.sin(phase + t * (back ? 11 : 8));
    path += `Q${x} ${Math.round(previous * 10) / 10} ${x + step / 2} ${Math.round((previous + y) * 5) / 10}`;
    x += step;
    previous = y;
  }

  return `${path}Q${x} 22 ${x} 22`;
}

function Ribbon({ wave, reply = false }: { wave: Wave; reply?: boolean }) {
  const tint = reply ? "url(#reply)" : "url(#mic)";

  const props = useAnimatedProps(() => {
    const { level, phase } = wave.get();

    if (!level) return { d: "M0 22", opacity: 0 };
    const angle = reply ? 2 - phase : phase;
    const offset = reply ? -1.4 : 1.4;
    const d = `M0 22${contour(level * 20, angle, false)}${contour(level * 14, angle + offset, true)}Z`;

    return { d, opacity: Math.min(1, level * 4.5) ** 2 };
  });

  return (
    <AnimatedPath
      animatedProps={props}
      stroke={tint}
      strokeWidth={1.15}
      strokeLinejoin="round"
      fill={tint}
      fillOpacity={0.19}
    />
  );
}

export const VoiceWave = memo(function VoiceWave({ mic, reply, colors, reduced }: Levels) {
  return (
    <View pointerEvents="none" style={{ flex: 1, minWidth: 0, height: 44 }}>
      <Svg width="100%" height="100%" viewBox="0 0 120 44" preserveAspectRatio="none">
        <Defs>
          <Tint id="line" colors={colors} fade />
          <Tint id="mic" colors={micColors} fade />
          <Tint id="reply" colors={replyColors} fade />
        </Defs>
        <Rect y={21.5} width={120} height={1} fill="url(#line)" opacity={0.5} />
        {!reduced && <Ribbon wave={mic} />}
        {!reduced && <Ribbon wave={reply} reply />}
      </Svg>
    </View>
  );
});
