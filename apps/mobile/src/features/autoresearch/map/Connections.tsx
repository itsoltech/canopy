import { StyleSheet } from "react-native";
import Animated, { useAnimatedProps, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, G, Path, Pattern, Rect } from "react-native-svg";
import { useColors } from "../../../ui/theme";
import type { Branch, Camera, Layout } from "./layout";

const Layer = Animated.createAnimatedComponent(G<{ matrix?: number[] }>);

function route(from: Branch, to: Branch, layout: Layout) {
  const start = from.x + layout.cardWidth / 2;
  const end = to.x + layout.cardWidth / 2;
  const y = from.y + layout.cardHeight;
  const top = to.y - 3;
  const mid = (y + top) / 2;
  const arrow = `M${end - 4} ${top - 5} L${end} ${top} L${end + 4} ${top - 5}`;

  if (start === end) return `M${start} ${y} V${top} ${arrow}`;
  // Siblings share one rail, even when a branch spans many screen widths.
  const turn = Math.sign(end - start) * 7;

  return `M${start} ${y} V${mid - 7} Q${start} ${mid} ${start + turn} ${mid} H${end - turn} Q${end} ${mid} ${end} ${mid + 7} V${top} ${arrow}`;
}

export function Connections({
  layout,
  camera,
  path,
}: {
  layout: Layout;
  camera: SharedValue<Camera>;
  path: Set<number>;
}) {
  const c = useColors();
  const normal: string[] = [];
  const selected: string[] = [];

  for (const node of layout.nodes) {
    const parent = layout.nodes.find((entry) => entry.index === node.parent);

    if (parent) (path.has(node.index) ? selected : normal).push(route(parent, node, layout));
  }

  const props = useAnimatedProps(() => {
    const { x, y, scale } = camera.get();

    return { matrix: [scale, 0, 0, scale, x, y] };
  });

  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
      <Defs>
        <Pattern id="dots" width={20} height={20} patternUnits="userSpaceOnUse">
          <Circle cx={10} cy={10} r={1} fill={c.ring} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#dots)" />
      <Layer animatedProps={props} fill="none" strokeLinecap="round" strokeLinejoin="round">
        {normal.length > 0 && (
          <Path d={normal.join(" ")} stroke={c.faint} vectorEffect="non-scaling-stroke" strokeWidth={1.5} />
        )}
        {selected.length > 0 && (
          <Path d={selected.join(" ")} stroke={c.accent} vectorEffect="non-scaling-stroke" strokeWidth={2.5} />
        )}
      </Layer>
    </Svg>
  );
}
