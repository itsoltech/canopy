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
import type { LayerList } from "./useLayers";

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
  list: LayerList;
  selected: CreativeLayer | undefined;
  offset: number;
  move: (offset: number) => void;
}

interface Row extends Track {
  index: number;
  layer: CreativeLayer;
  depth: number;
  expanded: boolean | undefined;
  toggle: LayerList["toggle"];
  selected: boolean;
  left: number;
  width: number;
  fontScale: number;
}

const Layer = memo(function Layer({
  preview,
  left,
  width,
  gutter,
  onSelect,
  index,
  layer,
  depth,
  expanded,
  toggle,
  selected,
  fontScale,
}: Row) {
  const c = useColors();
  const type = useTypography();
  const kind = types[layer.type];
  const ink = c[kind.color];
  const from = Math.max(preview.from, layer.from);
  const to = Math.min(preview.to, layer.from + layer.durationInFrames);
  const label = frameLabel(from, { from, to });
  const indent = Math.min(gutter * 0.16, depth * 8);
  const symbol = { width: ROW + indent, paddingLeft: indent };
  const fits = width >= label.length * type.caption.fontSize * fontScale * 0.7 + 16;

  return (
    <View style={[s.row, { borderColor: c.rule, backgroundColor: selected ? c.softAccent : undefined }]}>
      {expanded !== undefined && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? `Collapse “${layer.name}”` : `Expand “${layer.name}”`}
          accessibilityState={{ expanded }}
          onPress={() => toggle(index)}
          style={({ pressed }) => [s.symbol, symbol, pressed && { backgroundColor: c.pressed }]}
        >
          <Icon name={expanded ? "chevron-down" : "chevron-right"} color={ink} />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${kind.name} · ${layer.name} · ${label}`}
        accessibilityState={{ selected }}
        onPress={() => onSelect({ from, to, layer })}
        style={({ pressed }) => [s.track, pressed && { backgroundColor: c.pressed }]}
      >
        {expanded === undefined && (
          <View style={[s.symbol, symbol]}>
            <Icon name={selected ? "check" : kind.icon} color={ink} />
          </View>
        )}
        <Text
          numberOfLines={layer.name.includes(" ") && type.small.lineHeight * fontScale <= 22 ? 2 : 1}
          style={[type.small, { color: c.text, width: gutter - symbol.width - 6, marginRight: 6 }]}
        >
          {layer.name}
        </Text>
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
    </View>
  );
});

/** Window a native scroller so it also works inside the short-screen scroll fallback. */
export const TimelineLayers = memo(function TimelineLayers({
  list,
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
  const count = Math.min(PAGE, list.visible - offset);
  const header = offset ? ROW : 0;
  const initialOffset = useMemo(() => ({ x: 0, y: header }), [header]);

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

  // Only resolve the native window. Source indices remain stable when earlier siblings fold.
  const rows = useMemo(() => {
    const window = [];
    const { tree, layers } = list;

    for (let row = start; row < end; row++) {
      const index = tree.at(offset + row);
      const layer = layers[index];

      if (layer)
        window.push({
          index,
          layer,
          depth: tree.level(index) - 1,
          expanded: tree.expandable(index) ? !tree.collapsed(index) : undefined,
        });
    }

    return window;
  }, [list, offset, start, end]);

  return (
    <Animated.ScrollView
      nestedScrollEnabled
      directionalLockEnabled
      contentOffset={initialOffset}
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
          {rows.map((row) => (
            <Layer
              key={row.index}
              {...tracks}
              {...row}
              {...segment(view, width, row.layer.from, row.layer.from + row.layer.durationInFrames)}
              toggle={list.toggle}
              selected={row.layer === selected}
              fontScale={fontScale}
            />
          ))}
        </View>
      </View>
      {offset + count < list.visible && (
        <Button title="Show next layers" size="sm" reserveTouchTarget onPress={() => move(offset + PAGE)} />
      )}
    </Animated.ScrollView>
  );
});

const s = StyleSheet.create({
  row: { height: ROW, flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  track: { flex: 1, flexDirection: "row", alignItems: "center" },
  symbol: { height: ROW, alignItems: "center", justifyContent: "center" },
  lane: { flex: 1, minHeight: 0 },
  clip: { height: ROW - 10, borderRadius: 4, overflow: "hidden", justifyContent: "center" },
  range: { paddingHorizontal: 6, fontVariant: ["tabular-nums"] },
});
