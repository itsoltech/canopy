import { StyleSheet } from "react-native";
import Animated, { useAnimatedProps, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, G, Path, Pattern, Rect } from "react-native-svg";
import type { FlowLink } from "@canopy/domain/automations";
import { useColors } from "../../../ui/theme";
import { WIDTH, type Box, type Camera, type PreviewPath, type Drag } from "./geometry";

const Edge = Animated.createAnimatedComponent(Path);
const Layer = Animated.createAnimatedComponent(G<{ matrix?: number[] }>);

function connection(from: Box, to: Box, offset: number) {
  "worklet";
  const x = from.x + offset;
  const y = from.y + from.height;
  const end = to.x + WIDTH / 2;
  const top = to.y - 3;
  const arrow = `M${end - 5} ${top - 6} L${end} ${top} L${end + 5} ${top - 6}`;
  const mid = (y + top) / 2;

  if (top > y + 20) return `M${x} ${y} C${x} ${mid} ${end} ${mid} ${end} ${top} ${arrow}`;

  // A step dragged above its parent needs a return route outside the cards.
  const side = to.x < from.x ? to.x - 18 : to.x + WIDTH + 18;
  const via = Math.abs(to.x - from.x) > WIDTH + 20 ? (from.x + to.x + WIDTH) / 2 : side;

  return `M${x} ${y} C${x} ${y + 28} ${via} ${y + 28} ${via} ${y + 12} V${top - 12} C${via} ${top - 28} ${end} ${top - 28} ${end} ${top} ${arrow}`;
}

function Link({
  from,
  to,
  port,
  drag,
  active,
}: {
  from: Box;
  to: Box;
  port: FlowLink["port"];
  drag: Drag;
  active?: boolean;
}) {
  const c = useColors();
  const offset = WIDTH * (port === "yes" ? 0.25 : port === "no" ? 0.75 : 0.5);

  const props = useAnimatedProps(() => {
    const moved = drag.get();

    return { d: connection(moved?.id === from.id ? moved : from, moved?.id === to.id ? moved : to, offset) };
  });

  const color = port === "yes" ? c.success : port === "no" ? c.danger : c.icon;

  return (
    <Edge
      animatedProps={props}
      stroke={active ? c.action : color}
      opacity={active === false ? 0.35 : 1}
      strokeWidth={active ? 3.5 : 2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  );
}

export function Connections({
  boxes,
  links,
  camera,
  drag,
  path,
}: {
  boxes: Box[];
  links: readonly FlowLink[];
  camera: SharedValue<Camera>;
  drag: Drag;
  path?: PreviewPath;
}) {
  const c = useColors();
  const byId = new Map(boxes.map((box) => [box.id, box]));

  const props = useAnimatedProps(() => {
    const { x, y, scale } = camera.get();

    return { matrix: [scale, 0, 0, scale, x, y] };
  });

  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
      <Defs>
        <Pattern id="grid" width={20} height={20} patternUnits="userSpaceOnUse">
          <Circle cx={10} cy={10} r={1} fill={c.ring} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#grid)" />
      <Layer animatedProps={props}>
        {links.map(({ from, to, port }) => {
          const source = byId.get(from);
          const target = byId.get(to);

          if (!source || !target) return null;

          const active = path?.some((step) => step.id === from && step.port === port);

          return <Link key={from + "/" + port} from={source} to={target} port={port} drag={drag} active={active} />;
        })}
      </Layer>
    </Svg>
  );
}
