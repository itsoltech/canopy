import type { ResearchTrial } from "@canopy/domain/autoresearch";
import { retain, sameItems } from "@canopy/domain/same-items";
import type { Selection } from "../presentation";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { IconButton } from "../../../ui/Button";
import { motion, smoothOut, useReducedMotion } from "../../../ui/motion";
import { useColors, useTypography } from "../../../ui/theme";
import { BranchCard, FONT_LIMIT } from "./BranchCard";
import { Connections } from "./Connections";
import { useMapGestures } from "./gestures";
import { arrange, constrain, focus, lineage, zoom, type Camera, type Layout } from "./layout";

interface Props extends Selection {
  // Always a bounded window returned by branchMap.
  trials: readonly ResearchTrial[];
}

const Frame = Platform.OS === "android" ? View : GestureHandlerRootView;
const MIN_READABLE = 0.7;

export function BranchMap(props: Props) {
  const c = useColors();
  const type = useTypography();
  const { height, fontScale } = useWindowDimensions();
  const textScale = Math.max(1, (type.small.fontSize / 14) * Math.min(fontScale, FONT_LIMIT));
  const [width, setWidth] = useState(0);
  const maxHeight = Math.round(Math.max(192, Math.min(480, height * 0.55)));

  // Only numeric lineage changes affect geometry. A fresh snapshot, verdict or metric
  // does not move a branch or reset a pinch in progress.
  const [keep] = useState(() =>
    retain<ReturnType<typeof lineage>>((a, b) =>
      sameItems(a, b, (x, y) => x.index === y.index && x.parent === y.parent),
    ),
  );

  const links = useMemo(() => keep(lineage(props.trials)), [keep, props.trials]);

  const layout = useMemo(
    () => (width > 24 && links.length ? arrange(links, width, maxHeight, textScale) : null),
    [links, width, maxHeight, textScale],
  );

  return (
    <Frame style={[s.frame, { backgroundColor: c.overlay, borderColor: c.line }]}>
      <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
        {layout && <Canvas key={props.run.id} {...props} layout={layout} />}
      </View>
    </Frame>
  );
}

function useViewport(layout: Layout, index: number) {
  const reduced = useReducedMotion();
  const preferred = layout.fit >= layout.readable * MIN_READABLE ? layout.fit : layout.readable;
  const camera = useSharedValue(focus(layout, index, preferred));
  const previous = useRef({ layout, index });

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { layout, index };

    if (last.layout === layout && last.index === index) return;

    const view = camera.get();

    if (
      last.layout.width !== layout.width ||
      last.layout.cardWidth !== layout.cardWidth ||
      (last.layout !== layout && view.scale === last.layout.fit)
    ) {
      camera.set(focus(layout, index, preferred));

      return;
    }

    if (last.index === index) {
      // Another round arrived while reading this branch. Keep a manual viewport.
      camera.set(constrain(layout, view));

      return;
    }

    const node = layout.nodes.find((entry) => entry.index === index);

    if (!node) return;
    const x = view.x + node.x * view.scale;
    const y = view.y + node.y * view.scale;

    const visible =
      x >= 0 &&
      y >= 0 &&
      x + layout.cardWidth * view.scale <= layout.width &&
      y + layout.cardHeight * view.scale <= layout.height;

    if (visible && view.scale >= layout.readable * MIN_READABLE) return;
    const target = focus(layout, index, Math.max(view.scale, preferred));
    camera.set(reduced ? target : withTiming(target, { duration: motion.quick, easing: smoothOut }));
  }, [camera, index, layout, preferred, reduced]);

  function move(target: Camera) {
    camera.set(reduced ? target : withTiming(target, { duration: motion.quick, easing: smoothOut }));
  }

  function adjust(factor: number) {
    const center = { x: layout.width / 2, y: layout.height / 2 };
    move(zoom(layout, camera.get(), center, center, factor));
  }

  return {
    camera,
    adjust,
    fit: () => move(focus(layout, index, layout.fit)),
    center: () => move(focus(layout, index, layout.readable)),
  };
}

function Canvas({ layout, run, index, trials, current, metric, onSelect }: Props & { layout: Layout }) {
  const c = useColors();
  const { camera, adjust, fit, center } = useViewport(layout, current.index);
  const { gesture, pressed } = useMapGestures(layout, camera, onSelect);
  const overview = useDerivedValue(() => camera.get().scale < layout.readable * 0.6);
  const path = new Set<number>();

  for (
    let item: ResearchTrial | undefined = current;
    item && path.size < trials.length;
    item = index.parent(item.index)
  ) {
    if (!trials.includes(item)) break;
    path.add(item.index);
  }

  const layer = useAnimatedStyle(() => {
    const { x, y, scale } = camera.get();

    return { transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });

  return (
    <>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={[s.viewport, { height: layout.height }]}>
          <Connections layout={layout} camera={camera} path={path} />
          <Animated.View style={[s.layer, { width: layout.graphWidth, height: layout.graphHeight }, layer]}>
            {trials.map((trial) => {
              const node = layout.nodes.find((entry) => entry.index === trial.index);

              return (
                node && (
                  <BranchCard
                    key={trial.index}
                    node={node}
                    layout={layout}
                    trial={trial}
                    index={index}
                    run={run}
                    metric={metric}
                    selected={trial.index === current.index}
                    onPath={path.has(trial.index)}
                    pressed={pressed}
                    overview={overview}
                    onSelect={onSelect}
                  />
                )
              );
            })}
          </Animated.View>
        </View>
      </GestureDetector>
      <View style={[s.tools, { backgroundColor: c.surface, borderColor: c.line }]}>
        <IconButton style={s.button} icon="minus" label="Zoom out" onPress={() => adjust(1 / 1.4)} />
        <IconButton style={s.button} icon="plus" label="Zoom in" onPress={() => adjust(1.4)} />
        <View style={[s.divider, { backgroundColor: c.line }]} />
        <IconButton style={s.button} icon="arrows-pointing-out" label="Fit visible branches" onPress={fit} />
        <IconButton style={s.button} icon="circle-dot" label="Center selected trial" onPress={center} />
      </View>
    </>
  );
}

const s = StyleSheet.create({
  frame: { alignSelf: "stretch", overflow: "hidden", borderWidth: 1, borderRadius: 12, direction: "ltr" },
  viewport: { overflow: "hidden" },
  layer: { position: "absolute", left: 0, top: 0, transformOrigin: "left top" },
  tools: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  divider: { width: StyleSheet.hairlineWidth, height: 20 },
  button: { width: 48, height: 48 },
});
