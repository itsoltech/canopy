import type { MascotGlassPalette } from "@canopy/ui/mascot";
import { Defs, Ellipse, LinearGradient, Path, RadialGradient, Stop } from "react-native-svg";

export interface MascotGlassIds {
  base: string;
  core: string;
  glaze: string;
  rim: string;
  eye: string;
  glow: string;
}

export function mascotGlassIds(rawId: string): MascotGlassIds {
  const prefix = `mg-${rawId.replace(/[^a-z0-9_-]/gi, "") || "0"}`;

  return {
    base: `${prefix}-base`,
    core: `${prefix}-core`,
    glaze: `${prefix}-glaze`,
    rim: `${prefix}-rim`,
    eye: `${prefix}-eye`,
    glow: `${prefix}-glow`,
  };
}

export function MascotGlassDefs({ ids, glass }: { ids: MascotGlassIds; glass: MascotGlassPalette }) {
  return (
    <Defs>
      <LinearGradient id={ids.base} x1="12%" y1="8%" x2="88%" y2="92%">
        <Stop offset="0%" stopColor={glass.highlight} />
        <Stop offset="52%" stopColor={glass.base} />
        <Stop offset="100%" stopColor={glass.shadow} />
      </LinearGradient>
      <RadialGradient id={ids.core} cx="50%" cy="58%" r="54%">
        <Stop offset="0%" stopColor={glass.spec} stopOpacity={0.38} />
        <Stop offset="52%" stopColor={glass.highlight} stopOpacity={0.16} />
        <Stop offset="100%" stopColor={glass.highlight} stopOpacity={0} />
      </RadialGradient>
      <LinearGradient id={ids.glaze} x1="50%" y1="0%" x2="50%" y2="100%">
        <Stop offset="0%" stopColor="#ffffff" stopOpacity={0.48} />
        <Stop offset="38%" stopColor="#ffffff" stopOpacity={0.08} />
        <Stop offset="56%" stopColor="#ffffff" stopOpacity={0} />
        <Stop offset="78%" stopColor={glass.deepShadow} stopOpacity={0} />
        <Stop offset="100%" stopColor={glass.deepShadow} stopOpacity={0.28} />
      </LinearGradient>
      <LinearGradient id={ids.rim} x1="12%" y1="8%" x2="88%" y2="92%">
        <Stop offset="0%" stopColor="#ffffff" stopOpacity={0.72} />
        <Stop offset="45%" stopColor="#ffffff" stopOpacity={0.18} />
        <Stop offset="100%" stopColor="#ffffff" stopOpacity={0.36} />
      </LinearGradient>
      <LinearGradient id={ids.eye} x1="50%" y1="0%" x2="50%" y2="100%">
        <Stop offset="0%" stopColor={glass.eyeTop} />
        <Stop offset="100%" stopColor={glass.eyeBottom} />
      </LinearGradient>
      <RadialGradient id={ids.glow} cx="50%" cy="50%" r="50%">
        <Stop offset="0%" stopColor={glass.glow} stopOpacity={0.24} />
        <Stop offset="100%" stopColor={glass.glow} stopOpacity={0} />
      </RadialGradient>
    </Defs>
  );
}

export function MascotGlassGlow({ ids }: { ids: MascotGlassIds }) {
  return <Ellipse cx={20} cy={36.2} rx={11} ry={2.4} fill={`url(#${ids.glow})`} />;
}

export function MascotGlassBody({ d, ids, glass }: { d: string; ids: MascotGlassIds; glass: MascotGlassPalette }) {
  return (
    <>
      <Path
        d={d}
        fill={`url(#${ids.base})`}
        fillOpacity={0.93}
        stroke={glass.shadow}
        strokeOpacity={0.2}
        strokeWidth={0.9}
        strokeLinejoin="round"
      />
      <Path d={d} fill={`url(#${ids.core})`} />
      <Path d={d} fill={`url(#${ids.glaze})`} stroke={`url(#${ids.rim})`} strokeWidth={0.9} strokeLinejoin="round" />
    </>
  );
}

export function MascotGlassDot({ d, ids }: { d: string; ids: MascotGlassIds }) {
  return (
    <Path
      d={d}
      fill={`url(#${ids.base})`}
      fillOpacity={0.93}
      stroke={`url(#${ids.rim})`}
      strokeWidth={1.2}
      strokeLinejoin="round"
    />
  );
}
