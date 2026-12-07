import { normalizeColor } from "./color.ts";

/**
 * Chromatically shifted stops for the frosted-glass ("opal") mascot finish. All values are
 * six-digit `#rrggbb` hex strings so web SVG, data-URI images and react-native-svg render them
 * identically.
 */
export interface MascotGlassPalette {
  base: string;
  highlight: string;
  spec: string;
  shadow: string;
  deepShadow: string;
  glow: string;
  eyeTop: string;
  eyeBottom: string;
  eyeStroke: string;
  isDark: boolean;
}

const FALLBACK_COLOR = "#f97316";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) return [0, 0, l * 100];

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;

  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;

  return [h * 360, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = clamp(s, 0, 100) / 100;
  const light = clamp(l, 0, 100) / 100;

  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;

  const channel = (t: number) => {
    const wrapped = t < 0 ? t + 1 : t > 1 ? t - 1 : t;

    if (wrapped < 1 / 6) return p + (q - p) * 6 * wrapped;

    if (wrapped < 1 / 2) return q;

    if (wrapped < 2 / 3) return p + (q - p) * (2 / 3 - wrapped) * 6;

    return p;
  };

  const toByte = (v: number) =>
    Math.round(clamp(v, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${toByte(channel(hue + 1 / 3))}${toByte(channel(hue))}${toByte(channel(hue - 1 / 3))}`;
}

/** Derives warm-lit highlights, rich chromatic shadows and contrasting eye tones from a bot color. */
export function mascotGlassPalette(color: string): MascotGlassPalette {
  const hex = normalizeColor(color) ?? FALLBACK_COLOR;
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const isNeutral = s < 12;
  const isDark = l < 26;

  // Shift highlights gently warmer and shadows slightly deeper/richer so gradients avoid muddy grey.
  const warmShift = isNeutral ? 0 : h > 40 && h < 200 ? -10 : 8;
  const coolShift = isNeutral ? 0 : h > 15 && h < 70 ? -12 : 14;

  const baseS = s * 0.96;
  const baseL = isDark ? Math.max(l, 22) : clamp(l, 34, 66);

  return {
    base: hslToHex(h, baseS, baseL),
    highlight: hslToHex(
      h + warmShift,
      Math.max(baseS * 0.88, isNeutral ? 0 : 18),
      Math.min(92, baseL + (isDark ? 24 : 20)),
    ),
    spec: hslToHex(h + warmShift, Math.max(baseS * 0.55, 0), Math.min(97, baseL + 34)),
    shadow: hslToHex(
      h + coolShift,
      Math.min(100, baseS * (isNeutral ? 1 : 1.12)),
      Math.max(8, baseL - (isDark ? 14 : 26)),
    ),
    deepShadow: hslToHex(h + coolShift, Math.min(100, baseS * 1.15), Math.max(4, baseL - 36)),
    glow: hslToHex(h, Math.min(95, baseS), Math.max(45, baseL)),
    eyeTop: isDark ? "#ffffff" : "#2b2831",
    eyeBottom: isDark ? "#f4f4f0" : "#151417",
    eyeStroke: isDark ? "#f4f4f0" : "#151417",
    isDark,
  };
}
