import type { CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";
import { useCallback, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, usePanGesture, type PanGestureConfig } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useColors, useTypography } from "../../ui/theme";
import { TimelineHeader, TimelineNavigation } from "./TimelineControls";
import { TimelineLayers } from "./TimelineLayers";
import type { LayerList } from "./useLayers";
import { frameAt, range, reveal, segment, zoom, type Span } from "./timeline-scale";

interface Props {
  preview: CreativePreview;
  list: LayerList | undefined;
  frame: number;
  selection: CreativeSelection | undefined;
  onSeek: (frame: number) => void;
  onSelect: (range: CreativeSelection) => void;
}

export function Timeline(props: Props) {
  return <TimelineView key={props.preview.revision} {...props} />;
}

function useTimeline({ preview, frame, onSelect }: Props) {
  const [page, setPage] = useState<{ view: Span; pausedAt?: number }>(() => ({
    view: { from: preview.from, to: preview.to },
  }));

  const [anchor, setAnchor] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const latest = useRef({ frame, onSelect });

  useLayoutEffect(() => {
    latest.current = { frame, onSelect };
  }, [frame, onSelect]);

  // Follow page crossings, leaving manual paging alone until the playhead moves.
  const view = dragging || page.pausedAt === frame ? page.view : reveal(preview, page.view, frame);

  if (view !== page.view || (page.pausedAt !== undefined && page.pausedAt !== frame)) setPage({ view });

  const setView = useCallback((next: Span) => {
    setPage({ view: next, pausedAt: latest.current.frame });
  }, []);

  const select = useCallback(
    (next: CreativeSelection) => {
      setAnchor(undefined);
      const pausedAt = latest.current.frame;
      setPage((current) => ({ view: reveal(preview, current.view, next.from), pausedAt }));
      latest.current.onSelect(next);
    },
    [preview],
  );

  const adjust = useCallback(
    (factor: number) => {
      const target = latest.current.frame;
      setPage((current) => ({ view: zoom(preview, current.view, target, factor), pausedAt: target }));
    },
    [preview],
  );

  const cancel = useCallback(() => setAnchor(undefined), []);

  function mark() {
    if (anchor === undefined) setAnchor(frame);
    else select(range(anchor, frame));
  }

  return { view, setView, anchor, mark, cancel, adjust, select, setDragging };
}

function useRangeDrag(
  view: Span,
  gutter: number,
  width: number,
  selection: Span | undefined,
  setDragging: (dragging: boolean) => void,
  select: (next: Span) => void,
) {
  const start = useSharedValue(0);
  const draft = useSharedValue<Span | undefined>(undefined);
  const from = selection?.from ?? 0;
  const to = selection?.to ?? 0;

  const highlight = useAnimatedStyle(() => {
    const next = draft.get();
    const box = segment(view, width, next?.from ?? from, next?.to ?? to);

    return { ...box, opacity: box.width ? 1 : 0 };
  });

  // Keep the live highlight on the UI thread. Only commit the range once the finger lifts.
  const config = useMemo<PanGestureConfig>(
    () => ({
      enabled: width > 0,
      maxPointers: 1,
      hitSlop: { left: -gutter },
      activeOffsetX: [-6, 6],
      failOffsetY: [-10, 10],
      onBegin: ({ x }) => {
        "worklet";
        start.set(frameAt(view, x - gutter, width));
      },
      onActivate: ({ x }) => {
        "worklet";
        scheduleOnRN(setDragging, true);
        draft.set(range(start.get(), frameAt(view, x - gutter, width)));
      },
      onUpdate: ({ x }) => {
        "worklet";
        draft.set(range(start.get(), frameAt(view, x - gutter, width)));
      },
      onDeactivate: ({ x, canceled }) => {
        "worklet";
        draft.set(undefined);

        if (!canceled) scheduleOnRN(select, range(start.get(), frameAt(view, x - gutter, width)));
        scheduleOnRN(setDragging, false);
      },
    }),
    [draft, gutter, select, setDragging, start, view, width],
  );

  const gesture = usePanGesture(config);

  return { gesture, highlight };
}

function TimelineView(props: Props) {
  const { preview, list, frame, selection, onSeek } = props;
  const c = useColors();
  const type = useTypography();
  const { fontScale } = useWindowDimensions();

  // Jumping back to the start of the same scroll window must also reset its native offset.
  const [page, move] = useReducer(
    (current: { offset: number; key: number }, offset: number) => ({ offset, key: current.key + 1 }),
    { offset: 0, key: 0 },
  );

  // A replacement stream may publish fewer rows than the current scroll window starts at.
  if (page.offset && page.offset >= (list?.visible ?? 0)) move(0);

  const revealLayer = list?.reveal;

  const jump = useCallback(
    (index: number) => {
      const row = revealLayer?.(index) ?? -1;

      if (row >= 0) move(row);
    },
    [revealLayer],
  );

  const [size, setSize] = useState(0);
  const markWidth = 20 + 5.2 * type.small.fontSize * fontScale;
  const gutter = Math.round(Math.max(124, Math.min(size - 144, Math.max(markWidth, Math.min(232, size * 0.34)))));
  const width = Math.max(0, size - gutter);
  const { view, setView, anchor, mark, cancel, adjust, select, setDragging } = useTimeline(props);
  const current = anchor === undefined ? selection : range(anchor, frame);
  const { gesture, highlight } = useRangeDrag(view, gutter, width, current, setDragging, select);
  const head = segment(view, width, frame, frame + 1);
  const hasLayers = !!list?.visible;

  return (
    <View
      style={[s.root, { backgroundColor: c.surface, borderColor: c.line }]}
      onLayout={({ nativeEvent }) => setSize(nativeEvent.layout.width)}
    >
      <TimelineNavigation
        preview={preview}
        view={view}
        layerCount={list?.count ?? 0}
        onJump={jump}
        anchor={anchor}
        onCancel={cancel}
        onZoom={adjust}
        onView={setView}
      />
      {width > 0 && (
        <GestureDetector gesture={gesture}>
          <View collapsable={false} style={s.body}>
            <TimelineHeader
              preview={preview}
              view={view}
              width={width}
              gutter={gutter}
              frame={frame}
              marking={anchor !== undefined}
              onMark={mark}
              onSeek={onSeek}
              hasLayers={hasLayers}
            />
            {hasLayers && (
              <TimelineLayers
                preview={preview}
                view={view}
                list={list}
                key={page.key}
                offset={page.offset}
                move={move}
                width={width}
                gutter={gutter}
                onSelect={select}
                selected={anchor === undefined ? selection?.layer : undefined}
              />
            )}
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { left: gutter }]}>
              <View style={[s.edge, { backgroundColor: c.line }]} />
              <Animated.View
                style={[s.selection, { borderColor: c.accent, backgroundColor: c.softAccent }, highlight]}
              />
              {head.width > 0 && (
                <>
                  <View style={[s.head, { backgroundColor: c.accent, left: head.left }]} />
                  <View
                    style={[
                      s.handle,
                      { backgroundColor: c.accent, left: Math.max(0, Math.min(head.left - 4, width - 10)) },
                    ]}
                  />
                </>
              )}
            </View>
          </View>
        </GestureDetector>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, minWidth: 0, direction: "ltr", overflow: "hidden", borderTopWidth: StyleSheet.hairlineWidth },
  body: { flex: 1, minHeight: 0, overflow: "hidden" },
  edge: { position: "absolute", top: 0, bottom: 0, width: StyleSheet.hairlineWidth },
  selection: { position: "absolute", top: 38, bottom: 0, borderLeftWidth: 1, borderRightWidth: 1 },
  head: { position: "absolute", width: 2, top: 38, bottom: 0 },
  handle: {
    position: "absolute",
    top: 38,
    width: 10,
    height: 8,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
});
