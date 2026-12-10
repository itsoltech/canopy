import { mascotGlassBevel, mascotGlassGradients, mascotGlassLayers, type MascotGlassPalette } from "@canopy/ui/mascot";
import { Defs, Ellipse, LinearGradient, Path, RadialGradient, Stop } from "react-native-svg";

type GlassLayer = (typeof mascotGlassLayers)[number];

export type MascotGlassIds = Record<GlassLayer | "eye" | "glow" | "rim", string>;

export function mascotGlassIds(rawId: string): MascotGlassIds {
  const prefix = `mg-${rawId.replace(/[^a-z0-9_-]/gi, "") || "0"}`;

  return {
    base: `${prefix}-base`,
    shade: `${prefix}-shade`,
    light: `${prefix}-light`,
    rim: `${prefix}-rim`,
    eye: `${prefix}-eye`,
    glow: `${prefix}-glow`,
  };
}

export function MascotGlassDefs({ ids, glass }: { ids: MascotGlassIds; glass: MascotGlassPalette }) {
  const { linear, radial } = mascotGlassGradients(glass);
  const { rim } = mascotGlassBevel(glass);

  return (
    <Defs>
      {linear.map(({ name, x1, y1, x2, y2, stops }) => (
        <LinearGradient key={name} id={ids[name]} x1={x1} y1={y1} x2={x2} y2={y2}>
          {stops.map(([offset, color, opacity = 1]) => (
            <Stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
          ))}
        </LinearGradient>
      ))}
      {radial.map(({ name, cx, cy, r, stops }) => (
        <RadialGradient key={name} id={ids[name]} cx={cx} cy={cy} rx={r} ry={r}>
          {stops.map(([offset, color, opacity = 1]) => (
            <Stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
          ))}
        </RadialGradient>
      ))}
      <LinearGradient id={ids.rim} x1="17%" y1="10%" x2="84%" y2="94%">
        {rim.map(([offset, color, opacity]) => (
          <Stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
        ))}
      </LinearGradient>
    </Defs>
  );
}

export function MascotGlassGlow({ ids }: { ids: MascotGlassIds }) {
  return <Ellipse cx={20} cy={36.2} rx={11} ry={2.4} fill={`url(#${ids.glow})`} />;
}

export function mascotGlassLayerProps(ids: MascotGlassIds, layer: GlassLayer) {
  const fill = `url(#${ids[layer]})`;

  return layer === "light"
    ? { fill, stroke: `url(#${ids.rim})`, strokeWidth: 0.9, strokeLinejoin: "round" as const }
    : { fill };
}

export function MascotGlassBody({ d, ids }: { d: string; ids: MascotGlassIds }) {
  return mascotGlassLayers.map((layer) => <Path key={layer} d={d} {...mascotGlassLayerProps(ids, layer)} />);
}

export function MascotGlassDot({ d, ids }: { d: string; ids: MascotGlassIds }) {
  return <Path d={d} fill={`url(#${ids.base})`} />;
}
