import type { CreativeLayer, CreativeSelection } from "@canopy/domain/creative-preview";
import type { IconName } from "@canopy/ui/icons";
import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { useAnimatedScrollHandler } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { useColors, useTypography, type Colors } from "../../ui/theme";
import { frameLabel } from "./citation";
import { segment, type Span } from "./timeline-scale";

const ROW = 48;
const BLOCK = 8;

// Large absolute offsets lose precision on native displays. Page the scroll surface
// independently of the layer stream so that every row keeps its full touch target.
const PAGE = 2 ** 15;

const types = {
  sequence: { icon: "square-2-stack", name: "Sequence", color: "agent" },
  video: { icon: "play", name: "Video", color: "sky" },
  image: { icon: "photo", name: "Image", color: "warning" },
  audio: { icon: "musical-note", name: "Audio", color: "success" },
  title: { icon: "document-text", name: "Title", color: "danger" },
} satisfies Record<CreativeLayer["type"], { icon: IconName; name: string; color: keyof Colors }>;

interface Track {
  preview: Span;
  gutter: number;
  onSelect: (selection: CreativeSelection) => void;
}

interface Props extends Track {
  view: Span;
  width: number;
  layers: readonly CreativeLayer[];
  layerCount: number;
  selected: CreativeLayer | undefined;
  offset: number;
  move: (offset: number) => void;
}

interface Row extends Track {
  layer: CreativeLayer;
  selected: boolean;
  left: number;
  width: number;
  fontScale: number;
}

const Layer = memo(function Layer({ preview, left, width, gutter, onSelect, layer, selected, fontScale }: Row) {
  const c = useColors();
  const type = useTypography();
  const kind = types[layer.type];
  const ink = c[kind.color];
  const from = Math.max(preview.from, layer.from);
  const to = Math.min(preview.to, layer.from + layer.durationInFrames);
  const label = frameLabel(from, { from, to });
  const indent = Math.min(gutter * 0.16, (layer.depth ?? 0) * 8);
  const fits = width >= label.length * type.caption.fontSize * fontScale * 0.7 + 16;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${kind.name} · ${layer.name} · ${label}`}
      accessibilityState={{ selected }}
      onPress={() => onSelect({ from, to, layer })}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.pressed : selected ? c.softAccent : undefined, borderColor: c.rule },
      ]}
    >
      <View style={[s.name, { width: gutter, paddingLeft: 8 + indent }]}>
        <Icon name={selected ? "check" : kind.icon} color={ink} />
        <Text
          numberOfLines={layer.name.includes(" ") && type.small.lineHeight * fontScale <= 22 ? 2 : 1}
          style={[type.small, s.label, { color: c.text }]}
        >
          {layer.name}
        </Text>
      </View>
      <View style={s.lane}>
        {width > 0 && (
          <View
            style={[
              s.clip,
              { left, width },
              { borderColor: ink, borderWidth: selected ? 2 : 0, borderLeftWidth: 2, backgroundColor: `${ink}24` },
            ]}
          >
            {width >= 56 && (
              <Text numberOfLines={1} style={[type.caption, s.range, { color: c.text }]}>
                {fits ? label : layer.name}
              </Text>
            )}
          </View>
        )}
      </View>
    </Pressable>
  );
});

/** Window a native scroller so it also works inside the short-screen scroll fallback. */
export const TimelineLayers = memo(function TimelineLayers({
  layers,
  layerCount,
  selected,
  offset,
  move,
  view,
  width,
  ...tracks
}: Props) {
  const { fontScale } = useWindowDimensions();
  const [block, setBlock] = useState(0);
  const [height, setHeight] = useState(0);
  const count = Math.min(PAGE, layerCount - offset);
  const header = offset ? ROW : 0;

  const scroll = useAnimatedScrollHandler<{ previous?: number }>({
    onScroll: (event, context) => {
      const top = Math.max(0, event.contentOffset.y - header);
      const next = Math.floor(top / (ROW * BLOCK));

      if (context.previous === next) return;
      context.previous = next;
      scheduleOnRN(setBlock, next);
    },
  });

  const visible = Math.ceil(height / ROW);
  const first = Math.min(block * BLOCK, Math.max(0, count - visible));
  const start = Math.max(0, first - BLOCK);
  const end = Math.min(count, first + visible + 2 * BLOCK);
  // The array grows in place. Appending beyond the window doesn't copy older batches.
  const rows = useMemo(() => layers.slice(offset + start, offset + end), [layers, offset, start, end]);

  return (
    <Animated.ScrollView
      nestedScrollEnabled
      directionalLockEnabled
      contentInsetAdjustmentBehavior="never"
      keyboardShouldPersistTaps="handled"
      style={s.lane}
      onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
      onScroll={scroll}
      scrollEventThrottle={16}
    >
      {offset > 0 && (
        <Button
          title="Show previous layers"
          size="sm"
          reserveTouchTarget
          onPress={() => move(Math.max(0, offset - PAGE))}
        />
      )}
      <View style={{ height: count * ROW }}>
        <View style={{ top: start * ROW }}>
          {rows.map((layer, i) => (
            <Layer
              key={start + i}
              {...tracks}
              {...segment(view, width, layer.from, layer.from + layer.durationInFrames)}
              layer={layer}
              selected={layer === selected}
              fontScale={fontScale}
            />
          ))}
        </View>
      </View>
      {offset + count < layerCount && (
        <Button title="Show next layers" size="sm" reserveTouchTarget onPress={() => move(offset + PAGE)} />
      )}
    </Animated.ScrollView>
  );
});

const s = StyleSheet.create({
  row: { height: ROW, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  name: { flexDirection: "row", gap: 6, alignItems: "center", paddingRight: 8 },
  label: { flex: 1, minWidth: 0 },
  lane: { flex: 1, minHeight: 0 },
  clip: { height: ROW - 10, borderRadius: 4, overflow: "hidden", justifyContent: "center" },
  range: { paddingHorizontal: 6, fontVariant: ["tabular-nums"] },
});
