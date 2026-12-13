import { memo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedProps, useAnimatedStyle } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import type { RTCPeerConnection } from "react-native-webrtc";
import { useForegroundInterval } from "../../ui/interval";
import { motion, useReducedMotion, useTween } from "../../ui/motion";

const sampleIntervalMs = 250;
const micColors = ["#00c8b3", "#00bfea", "#4783ff"] as const;
const replyColors = ["#886bff", "#b35bff", "#f062bc"] as const;
const quietColors = ["#8594a7", "#8594a7", "#8594a7"] as const;
const bothColors = [micColors[0], replyColors[0], "#c85bf8"] as const;

type Colors = readonly [string, string, string];

const silence = { mic: 0, reply: 0 };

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

export function useVoiceLevels(peer: RTCPeerConnection | undefined, muted: boolean) {
  const reduced = useReducedMotion();
  const [levels, setLevels] = useState(silence);
  const reading = useRef(false);

  useForegroundInterval(
    () => {
      if (!peer || reading.current) return;
      reading.current = true;
      void readLevels(peer)
        .then(({ mic, reply }) => {
          if (peer.connectionState === "closed") return;
          setLevels(mic || reply ? { mic, reply } : silence);
        })
        .catch(() => setLevels(silence))
        .finally(() => {
          reading.current = false;
        });
    },
    sampleIntervalMs,
    Boolean(peer),
  );

  const mic = muted ? 0 : levels.mic;
  const reply = levels.reply;
  const colors = reply ? (mic ? bothColors : replyColors) : muted ? quietColors : micColors;
  const speaker = reply ? (mic ? "Both" : "Codex") : mic ? "You" : muted ? "Mic muted" : "Listening";

  return { mic: reduced ? 0 : mic, reply: reduced ? 0 : reply, colors, speaker, reduced };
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
  const opacity = useTween(0.52 + Math.max(mic, reply) * 0.48);
  const glow = useAnimatedStyle(() => ({ opacity: opacity.get() }));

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

// Each channel draws one path. Ease between measured samples on the UI thread, with no idle frame loop.
function Ribbon({ level, reply = false }: { level: number; reply?: boolean }) {
  const amplitude = useTween(level, { duration: motion.quick });
  const phase = useTween(level * 4);

  const props = useAnimatedProps(() => {
    const height = amplitude.get() * (reply ? -1 : 1);
    const shift = Math.sin(phase.get()) * 8;
    let d = "";

    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const a = height * (30 - 40 * t);
      const b = height * (10 + 26 * t);
      d += `M0 22 C16 22 18 ${22 + a} ${36 + shift} 22 S${55 + shift} ${22 - b} 68 22 S88 22 100 22`;
    }

    return { d, opacity: Math.min(1, Math.abs(height) * 8) };
  });

  return (
    <AnimatedPath animatedProps={props} stroke={reply ? "url(#reply)" : "url(#mic)"} strokeWidth={1.1} fill="none" />
  );
}

export const VoiceWave = memo(function VoiceWave({ mic, reply, colors, reduced }: Levels) {
  return (
    <View pointerEvents="none" style={{ flex: 1, minWidth: 0, height: 44 }}>
      <Svg width="100%" height="100%" viewBox="0 0 100 44" preserveAspectRatio="none">
        <Defs>
          <Tint id="line" colors={colors} fade />
          <Tint id="mic" colors={micColors} fade />
          <Tint id="reply" colors={replyColors} fade />
        </Defs>
        <Path d="M0 22H100" stroke="url(#line)" opacity={0.6} />
        {!reduced && <Ribbon level={mic} />}
        {!reduced && <Ribbon level={reply} reply />}
      </Svg>
    </View>
  );
});
