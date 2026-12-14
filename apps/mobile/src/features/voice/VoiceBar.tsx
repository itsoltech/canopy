import { useState, type ReactNode } from "react";
import { ActivityIndicator, Linking, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Button, IconButton } from "../../ui/components";
import { Switch } from "../../ui/Switch";
import { useLiveTime } from "../../ui/time";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import type { VoiceSession } from "./useVoiceCall";
import { useVoiceLevels, VoiceGlow, VoiceWave } from "./VoiceWave";

function useVoiceText() {
  const { fontScale } = useWindowDimensions();
  const type = useTypography();

  return { type, scale: Math.max(1, (type.small.fontSize * fontScale) / 14) };
}

export function VoiceBar({ session, retry }: { session: VoiceSession; retry: ReactNode }) {
  const { state, close } = session;

  if (state.phase !== "idle") return <CallStrip session={session} />;

  if (!state.error) return null;

  return <VoiceError message={state.error} close={close} microphone={state.microphone} retry={state.retry && retry} />;
}

function VoiceError({
  message,
  close,
  microphone,
  retry,
}: {
  message: string;
  close: () => void;
  microphone?: boolean;
  retry: ReactNode;
}) {
  const c = useColors();
  const { type, scale } = useVoiceText();

  return (
    <View style={layout.error}>
      <View style={layout.explanation}>
        <Text
          accessibilityRole="alert"
          style={[type.small, layout.message, { color: c.danger, minWidth: scale > 1.25 ? "100%" : 170 * scale }]}
        >
          {message}
        </Text>
        {microphone ? (
          <Button
            size="sm"
            title="Open settings"
            style={layout.pill}
            reserveTouchTarget
            onPress={() => void Linking.openSettings().catch(() => {})}
          />
        ) : (
          retry
        )}
      </View>
      <IconButton icon="x-mark" label="Dismiss voice error" round onPress={close} />
    </View>
  );
}

function CallStrip({ session }: { session: VoiceSession }) {
  const c = useColors();
  const { type, scale } = useVoiceText();
  const { state, close, toggleMute } = session;
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const live = state.phase === "live";
  const speaker = live ? state.speaker : undefined;
  const muted = (live || state.phase === "connecting") && state.muted;
  const levels = useVoiceLevels(live ? state.peer : undefined, muted);
  const compact = width < (speaker ? 480 : 360) * scale;
  const dot = levels.colors[0];

  return (
    <View
      onLayout={({ nativeEvent }) => setSize(nativeEvent.layout)}
      style={[layout.strip, { backgroundColor: c.surface }]}
    >
      <VoiceGlow {...levels} width={width} height={height} />
      <View style={[layout.row, live && !compact && layout.singleRow]}>
        {live ? (
          <View style={[layout.live, compact ? layout.stacked : layout.inline]}>
            <View style={[layout.status, { minWidth: 96 * scale }]}>
              <View style={[layout.indicator, { backgroundColor: dot, boxShadow: `0 0 0 3px ${dot}30` }]} />
              <View>
                <Text style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}>
                  {levels.speaker}
                </Text>
                <Elapsed start={state.connectedAt} />
              </View>
            </View>
            {(!compact || !levels.reduced) && <VoiceWave {...levels} />}
          </View>
        ) : (
          <View style={[layout.status, layout.waiting, { minWidth: 132 * scale }]}>
            <ActivityIndicator size="small" color={c.muted} />
            <Text accessibilityLiveRegion="polite" style={[type.small, { flexShrink: 1, color: c.text }]}>
              {state.phase === "permission" ? "Waiting for microphone access…" : "Connecting…"}
            </Text>
          </View>
        )}
        {speaker && (
          <View style={layout.speaker}>
            <Text accessible={false} style={[type.small, { color: c.text }]}>
              Speaker
            </Text>
            <Switch
              label="Speaker"
              size="sm"
              value={speaker.enabled}
              disabled={speaker.busy}
              onChange={session.setSpeaker}
            />
          </View>
        )}
        <View style={layout.actions}>
          {state.phase !== "permission" && (
            <Button
              size="sm"
              title={muted ? "Unmute" : "Mute"}
              onPress={toggleMute}
              style={[layout.pill, { minWidth: 78 * scale }]}
              reserveTouchTarget
            />
          )}
          <Button
            title={live ? "End" : "Cancel"}
            label={live ? "End voice call" : "Cancel voice mode"}
            variant="danger"
            size="sm"
            style={[layout.pill, { minWidth: (live ? 48 : 68) * scale }]}
            reserveTouchTarget
            onPress={close}
          />
        </View>
      </View>
      {speaker?.failed && (
        <Text accessibilityRole="alert" style={[type.small, layout.message, { color: c.danger }]}>
          {speaker.enabled ? "Couldn’t turn off the speaker. Try again." : "Couldn’t turn on the speaker. Try again."}
        </Text>
      )}
    </View>
  );
}

function Elapsed({ start }: { start: number }) {
  const c = useColors();
  const type = useTypography();
  const now = useLiveTime(true);
  const elapsed = Math.max(0, Math.floor((now - start) / 1000));
  const minutes = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const seconds = String(elapsed % 60).padStart(2, "0");

  return (
    <Text style={[type.meta, { color: c.muted, fontVariant: ["tabular-nums"] }]}>
      {minutes}:{seconds}
    </Text>
  );
}

const layout = StyleSheet.create({
  error: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, paddingVertical: 4 },
  explanation: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10 },
  message: { flexGrow: 1, flexShrink: 1, maxWidth: "100%", paddingVertical: 4 },
  strip: { borderRadius: 16, overflow: "hidden", paddingHorizontal: 10, paddingVertical: 4, marginBottom: 4 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 8 },
  singleRow: { flexWrap: "nowrap" },
  live: { flexDirection: "row", alignItems: "center", gap: 8 },
  stacked: { width: "100%" },
  inline: { width: 0, flexGrow: 1 },
  speaker: { flexDirection: "row", alignItems: "center", paddingLeft: 5 },
  status: { flexDirection: "row", alignItems: "center", gap: 9, paddingLeft: 5 },
  waiting: { flexGrow: 1, flexShrink: 1, maxWidth: "100%", minHeight: 40 },
  indicator: { width: 8, height: 8, borderRadius: 4 },
  actions: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, marginLeft: "auto" },
  pill: { borderRadius: 24 },
});
