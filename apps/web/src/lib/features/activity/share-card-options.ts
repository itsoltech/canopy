import { hexLuminance } from "@canopy/ui/color";
import type { ThemeTokenName } from "@canopy/ui/theme-builder";

export interface ActivityCardLayout {
  value: string;
  label: string;
  width: number;
  height: number;
  margin: number;
  header: { baseline: number; size: number; dateSize: number; logoSize: number };
  stats: { columns: number; baseline: number; rowHeight: number; size: number; labelSize: number };
  calendar: { top: number; bands: number; bandGap: number; labelSize: number };
  footer: { baseline: number; size: number; noteSize: number };
}

export const activityCardLayouts: readonly [ActivityCardLayout, ...ActivityCardLayout[]] = [
  {
    value: "landscape",
    label: "Landscape",
    width: 1200,
    height: 628,
    margin: 48,
    header: { baseline: 104, size: 50, dateSize: 20, logoSize: 168 },
    stats: { columns: 5, baseline: 228, rowHeight: 0, size: 38, labelSize: 17 },
    calendar: { top: 342, bands: 1, bandGap: 0, labelSize: 15 },
    footer: { baseline: 535, size: 21, noteSize: 16 },
  },
  {
    value: "square",
    label: "Square",
    width: 1080,
    height: 1080,
    margin: 60,
    header: { baseline: 151, size: 72, dateSize: 26, logoSize: 180 },
    stats: { columns: 3, baseline: 325, rowHeight: 150, size: 64, labelSize: 24 },
    calendar: { top: 694, bands: 1, bandGap: 0, labelSize: 18 },
    footer: { baseline: 931, size: 28, noteSize: 20 },
  },
  {
    value: "portrait",
    label: "Portrait",
    width: 1080,
    height: 1350,
    margin: 60,
    header: { baseline: 141, size: 72, dateSize: 26, logoSize: 180 },
    stats: { columns: 2, baseline: 267, rowHeight: 115, size: 54, labelSize: 24 },
    calendar: { top: 662, bands: 2, bandGap: 46, labelSize: 23 },
    footer: { baseline: 1264, size: 28, noteSize: 19 },
  },
];

export interface ActivityCardPalette {
  background: string;
  ink: string;
  muted: string;
  heat: readonly [string, string, string, string, string];
}

const presets = [
  {
    value: "canopy",
    label: "Canopy",
    background: "#111d17",
    ink: "#eef7f1",
    muted: "#b0c7ba",
    heat: ["#25362e", "#26523d", "#307452", "#439e6e", "#79d6a1"],
  },
  {
    value: "paper",
    label: "Paper",
    background: "#faf1e3",
    ink: "#34221a",
    muted: "#714d3b",
    heat: ["#eadac8", "#e7b891", "#d68d66", "#b65c39", "#873b26"],
  },
  {
    value: "midnight",
    label: "Midnight",
    background: "#12152a",
    ink: "#f0efff",
    muted: "#b6bbde",
    heat: ["#262a49", "#353b70", "#505bc2", "#828af2", "#bbbaff"],
  },
] as const satisfies readonly (ActivityCardPalette & { value: string; label: string })[];

export const activityCardStyles = [...presets, { value: "appearance", label: "Match appearance" }] as const;

export function activityCardPreset(style: string): ActivityCardPalette {
  return presets.find(({ value }) => value === style) ?? presets[0];
}

function contrast(first: string, second: string) {
  const a = hexLuminance(first);
  const b = hexLuminance(second);

  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function useLightWordmark(background: string) {
  return contrast(background, "#dfecd0") > contrast(background, "#194a34");
}

function blend(background: string, color: string, amount: number) {
  const channels = [1, 3, 5].map((offset) => {
    const from = Number.parseInt(background.slice(offset, offset + 2), 16);
    const to = Number.parseInt(color.slice(offset, offset + 2), 16);

    return Math.round(from + (to - from) * amount)
      .toString(16)
      .padStart(2, "0");
  });

  return "#" + channels.join("");
}

export function activityCardBackgroundTint({ background, ink, muted, heat }: ActivityCardPalette) {
  const readable = (color: string) => contrast(color, ink) >= 4.5 && contrast(color, muted) >= 4.5;

  for (const weight of [0.25, 0.15, 0.07]) {
    const tint = blend(background, heat[4], weight);

    if (readable(tint)) return tint;
  }

  const neutral = hexLuminance(background) > hexLuminance(ink) ? "#ffffff" : "#000000";
  const tint = blend(background, neutral, 0.08);

  return readable(tint) ? tint : background;
}

export function appearanceCardPalette(
  theme: Readonly<Pick<Record<ThemeTokenName, string>, "canvas" | "ink" | "muted" | "accent">>,
): ActivityCardPalette {
  const { canvas, accent } = theme;
  const fallback = contrast(canvas, "#ffffff") >= contrast(canvas, "#000000") ? "#ffffff" : "#000000";
  const ink = contrast(canvas, theme.ink) >= 4.5 ? theme.ink : fallback;
  const muted = contrast(canvas, theme.muted) >= 4.5 ? theme.muted : ink;
  const heat = contrast(canvas, accent) >= 2.5 ? accent : blend(accent, ink, 0.55);

  return {
    background: canvas,
    ink,
    muted,
    heat: [
      blend(canvas, ink, 0.09),
      blend(canvas, heat, 0.28),
      blend(canvas, heat, 0.48),
      blend(canvas, heat, 0.72),
      heat,
    ],
  };
}
