import { useRef, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import type { RTCPeerConnection } from "react-native-webrtc";
import { Button, IconButton } from "../../ui/components";
import { useForegroundInterval } from "../../ui/interval";
import { useReducedMotion } from "../../ui/motion";
import { useLiveTime } from "../../ui/time";
import { useColors, useTypography } from "../../ui/theme";
import type { VoiceSession } from "./useVoiceCall";
import type { VoiceState } from "./voice-call";

type Live = Extract<VoiceState, { phase: "live" }>;

export function VoiceBar({ session }: { session: VoiceSession }) {
  const c = useColors();
  const type = useTypography();
  const { state, close, toggleMute } = session;

  if (state.phase === "idle") {
    if (!state.error) return null;

    return (
      <View style={[layout.bar, { backgroundColor: c.surface, borderColor: c.line }]}>
        <View style={[layout.description, { gap: 6 }]}>
          <Text accessibilityRole="alert" style={[type.small, { color: c.danger }]}>
            {state.error}
          </Text>
          {state.microphone && (
            <Button
              size="sm"
              title="Open settings"
              style={{ alignSelf: "flex-start" }}
              onPress={() => void Linking.openSettings().catch(() => {})}
            />
          )}
        </View>
        <IconButton icon="x-mark" size="sm" label="Dismiss voice error" onPress={close} />
      </View>
    );
  }

  const live = state.phase === "live";

  return (
    <View style={[layout.bar, { backgroundColor: c.surface, borderColor: c.line }]}>
      {live ? (
        <>
          <CallStatus state={state} />
          <Button size="sm" title={state.muted ? "Unmute" : "Mute"} onPress={toggleMute} reserveTouchTarget />
        </>
      ) : (
        <Text accessibilityLiveRegion="polite" style={[type.small, layout.description, { color: c.text }]}>
          {state.phase === "permission" ? "Waiting for microphone access…" : "Connecting…"}
        </Text>
      )}
      <Button
        title={live ? "End" : "Cancel"}
        label={live ? "End voice call" : "Cancel voice mode"}
        variant={live ? "danger" : "ghost"}
        size="sm"
        reserveTouchTarget
        onPress={close}
      />
    </View>
  );
}

function CallStatus({ state }: { state: Live }) {
  const c = useColors();
  const type = useTypography();
  const now = useLiveTime(true);
  const elapsed = Math.max(0, Math.floor((now - state.connectedAt) / 1000));
  const minutes = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const seconds = String(elapsed % 60).padStart(2, "0");

  const reduced = useReducedMotion();
  const [levels, setLevels] = useState({ mic: 0, reply: 0 });
  const reading = useRef(false);

  useForegroundInterval(() => {
    if (reading.current) return;
    reading.current = true;
    void readLevels(state.peer)
      .then(setLevels)
      .catch(() => {})
      .finally(() => {
        reading.current = false;
      });
  }, 250);

  const mic = state.muted ? 0 : levels.mic;
  const reply = levels.reply;
  const speaker = reply ? (mic ? "Both" : "Codex") : mic ? "You" : state.muted ? "Mic muted" : "Listening";

  return (
    <View style={layout.status}>
      <View>
        <Text style={[type.small, { color: c.text }]}>{speaker}</Text>
        <Text style={[type.meta, { color: c.muted, fontVariant: ["tabular-nums"] }]}>
          {minutes}:{seconds}
        </Text>
      </View>
      {!reduced && (
        <View accessible={false} style={layout.meters}>
          <View style={[layout.level, { backgroundColor: c.success, width: `${mic}%` }]} />
          <View style={[layout.level, { backgroundColor: c.agent, width: `${reply}%` }]} />
        </View>
      )}
    </View>
  );
}

// WebRTC reports linear levels. Read only the local source and received audio, never the outbound echo.
async function readLevels(peer: RTCPeerConnection) {
  const stats: Map<string, { type: string; audioLevel?: number }> = await peer.getStats();
  const levels = { mic: 0, reply: 0 };

  for (const stat of stats.values()) {
    if (!stat.audioLevel || stat.audioLevel < 0.015) continue;
    const value = Math.min(100, Math.round(Math.sqrt(stat.audioLevel) * 160));

    if (stat.type === "media-source") levels.mic = value;

    if (stat.type === "inbound-rtp") levels.reply = value;
  }

  return levels;
}

const layout = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 52,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderWidth: 1,
    borderRadius: 16,
  },
  status: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  description: { flex: 1, paddingVertical: 4 },
  meters: { flex: 1, gap: 3 },
  level: { height: 4, borderRadius: 2 },
});
