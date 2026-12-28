import type { CreativePreview } from "@canopy/domain/creative-preview";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Button, IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { useColors, useTypography } from "../../ui/theme";
import { LayerJump } from "./LayerJump";
import { frameLabel } from "./citation";
import { frameAt, ticks, viewport, waveform, type Span } from "./timeline-scale";

interface Scale {
  preview: CreativePreview;
  view: Span;
}

interface Navigation extends Scale {
  layerCount: number;
  onJump: (offset: number) => void;
  anchor: number | undefined;
  onCancel: () => void;
  onZoom: (factor: number) => void;
  onView: (view: Span) => void;
}

export const TimelineNavigation = memo(function TimelineNavigation({
  preview,
  view,
  anchor,
  layerCount,
  onJump,
  onCancel,
  onZoom,
  onView,
}: Navigation) {
  const c = useColors();
  const type = useTypography();
  const length = view.to - view.from;
  const duration = preview.to - preview.from;
  const zoomed = length < duration;

  return (
    <View style={[s.toolbar, { borderColor: c.line }]}>
      <View style={s.navigation}>
        {zoomed && (
          <IconButton
            icon="chevron-left"
            label="Show earlier frames"
            disabled={view.from === preview.from}
            onPress={() => onView(viewport(preview, view.from - length, length))}
          />
        )}
        {anchor !== undefined ? (
          <View style={s.cancel}>
            {!zoomed && (
              <Text numberOfLines={1} style={[type.meta, s.hint, { color: c.text }]}>
                {frameLabel(anchor)}
              </Text>
            )}
            <IconButton icon="x-mark" label="Cancel range" onPress={onCancel} />
          </View>
        ) : zoomed ? (
          <View style={[s.overview, { backgroundColor: c.track }]}>
            <View style={{ flex: view.from - preview.from }} />
            <View style={[s.thumb, { flex: length, backgroundColor: c.muted }]} />
            <View style={{ flex: preview.to - view.to }} />
          </View>
        ) : layerCount > 20 ? (
          <LayerJump count={layerCount} onJump={onJump} />
        ) : (
          <Text numberOfLines={2} adjustsFontSizeToFit style={[type.meta, s.hint, { color: c.muted }]}>
            Drag to select frames.
          </Text>
        )}
        {zoomed && (
          <IconButton
            icon="chevron-right"
            label="Show later frames"
            disabled={view.to === preview.to}
            onPress={() => onView(viewport(preview, view.to, length))}
          />
        )}
      </View>
      <IconButton icon="minus" label="Zoom out" disabled={!zoomed} onPress={() => onZoom(2)} />
      <IconButton icon="plus" label="Zoom in" disabled={length <= 1} onPress={() => onZoom(0.5)} />
      <IconButton
        icon="arrows-pointing-in"
        label="Fit timeline"
        disabled={!zoomed}
        onPress={() => onView({ from: preview.from, to: preview.to })}
      />
    </View>
  );
});

interface RulerProps extends Scale {
  width: number;
  hasLayers: boolean;
}

const Ruler = memo(function Ruler({ preview, view, width, hasLayers }: RulerProps) {
  const c = useColors();
  const type = useTypography();
  const { fontScale } = useWindowDimensions();
  const marks = ticks(view, preview.fps, width, type.caption.fontSize * Math.max(1, fontScale));
  const path = useMemo(() => waveform(preview, view, width), [preview, view, width]);

  return (
    <View pointerEvents="none" style={s.fill}>
      <View style={s.ruler}>
        {marks.map(({ left, text }, index) => (
          <View key={index} style={[s.tick, { left, width: (marks[index + 1]?.left ?? width) - left }]}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={[type.caption, s.time, { color: c.muted }]}>
              {text}
            </Text>
            <View style={[s.notch, { backgroundColor: c.muted }]} />
          </View>
        ))}
      </View>
      {path ? (
        <View style={[s.mix, { backgroundColor: c.well }]}>
          <Svg width={width} height="80%" viewBox={`0 0 ${width} 32`} preserveAspectRatio="none">
            <Path d={path} stroke={c.success} strokeWidth={2} />
          </Svg>
        </View>
      ) : !hasLayers ? (
        <View style={[s.mix, { backgroundColor: c.softAccent }]} />
      ) : null}
    </View>
  );
});

interface Header extends RulerProps {
  gutter: number;
  frame: number;
  marking: boolean;
  onMark: () => void;
  onSeek: (frame: number) => void;
}

export function TimelineHeader({ gutter, frame, marking, onMark, onSeek, ...ruler }: Header) {
  const c = useColors();
  const type = useTypography();
  const { preview, view, width, hasLayers } = ruler;
  const mix = Boolean(preview.peaks?.length);

  return (
    <View style={[s.header, { borderColor: c.line }, hasLayers ? { height: mix ? 84 : 48 } : s.fill]}>
      <View style={{ width: gutter }}>
        <Button
          title={marking ? "Mark end" : "Mark start"}
          hint={marking ? "Select through the current frame." : "Start a range at the current frame."}
          variant={marking ? "secondary" : "ghost"}
          size="sm"
          reserveTouchTarget
          onPress={onMark}
        />
        {(mix || !hasLayers) && (
          <View style={s.legend}>
            <Icon name={mix ? "musical-note" : "play"} color={mix ? c.success : c.sky} />
            <Text numberOfLines={1} style={[type.meta, { color: c.text, flex: 1 }]}>
              {mix ? "Mix" : "Preview"}
            </Text>
          </View>
        )}
      </View>
      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel="Playhead"
        accessibilityValue={{ text: frameLabel(frame) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          if (actionName === "increment") onSeek(Math.min(preview.to - 1, frame + 1));

          if (actionName === "decrement") onSeek(Math.max(preview.from, frame - 1));
        }}
        onPress={({ nativeEvent }) => {
          if (Number.isFinite(nativeEvent.locationX)) onSeek(frameAt(view, nativeEvent.locationX, width));
        }}
        style={s.fill}
      >
        <Ruler {...ruler} />
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  toolbar: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  navigation: { flex: 1, minWidth: 0, flexDirection: "row", gap: 8, alignItems: "center" },
  cancel: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  overview: { flex: 1, flexDirection: "row", height: 5, borderRadius: 3 },
  thumb: { minWidth: 5, borderRadius: 3 },
  hint: { flex: 1, paddingLeft: 6, fontVariant: ["tabular-nums"] },
  header: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  legend: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8 },
  ruler: { height: 48, overflow: "hidden" },
  tick: { position: "absolute", top: 0, bottom: 0, justifyContent: "center" },
  time: { paddingHorizontal: 4, fontVariant: ["tabular-nums"] },
  notch: { position: "absolute", bottom: 0, width: 1, height: 6 },
  mix: { flex: 1, justifyContent: "center" },
});
