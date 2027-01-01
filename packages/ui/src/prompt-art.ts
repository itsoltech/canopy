import { palette } from "./tokens.ts";

/** Each strip uses the same 22 × 18 view box, including room for the trail behind a sprite. */
export const promptArt = {
  cursor: "M5 1L20 9L13.5 10.5L16 16L12 17L9.5 11.5L5 16Z",
  glint: "M2 5L2.8 7.2L5 8L2.8 8.8L2 11L1.2 8.8L0 8L1.2 7.2Z",
  flame: "M11 17C3 17 2 10 6 6Q6 9 8 9C7 6 12 4 10 0Q16 3 15 9Q17 8 17 6C21 12 17 17 11 17Z",
  ember: "M11 17C7 17 7 12 10 10Q10 12 11 12Q13 10 12 7C17 12 15 17 11 17Z",
  steam: "M3 9Q5 7 3 5T4 1M19 11Q21 9 19 7T20 3",
  thought: "M8 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  bulb: "M8 13C8 11 5.5 10 5.5 7a5.5 5.5 0 0 1 11 0C16.5 10 14 11 14 13ZM8 14H14V15.5H8ZM9 16.5H13Q11 19 9 16.5Z",
  filament: "M9 7L11 9L13 7M11 9V12",
  rays: "M1 7H3M2.5 2L4 3.5M2.5 12L4 10.5M19 7H21M18 3.5L19.5 2M18 10.5L19.5 12",
  bug: "M6 5H8V7H10V5H12V4H16V6H18V4H20V2H22V7H20V9H22V11H20V13H19V11H16V12H10V10H8V8H6Z",
  eye: "M16 7H18V9H16Z",
  legs: "M10 11H12V13H10V15H8V13H10ZM14 11H16V13H18V15H16V14H14Z",
  dust: "M0 10H4V11H0ZM3 13H6V15H3ZM1 6H3V7H1Z",
} as const;

/** Still frames for the instruction preview. Even-odd fill cuts the eye and the ember out of the silhouette. */
export const promptGlyphs = {
  swarm: promptArt.glint + promptArt.cursor,
  heat: promptArt.flame + promptArt.ember,
  zerg: promptArt.dust + promptArt.bug + promptArt.eye + promptArt.legs,
  idea:
    promptArt.bulb +
    "M1 6H4V8H1ZM18 6H21V8H18ZM2 2L3 1L5 3L4 4ZM17 3L19 1L20 2L18 4ZM2 12L4 10L5 11L3 13ZM17 11L18 10L20 12L19 13Z",
} as const;

export const particles = [0, 1, 2, 3, 4, 5] as const;

const hues = {
  swarm: ["cyan", "sky", "sky", "blue", "blue", "violet"],
  heat: ["orange", "rose", "orange", "orange", "rose", "orange"],
  zerg: ["violet", "violet", "fuchsia", "fuchsia", "pink", "pink"],
  idea: ["cyan", "teal", "emerald", "emerald", "lime", "amber"],
} as const;

export function particleDelay(kind: keyof typeof hues, index: (typeof particles)[number]) {
  return kind === "swarm" || kind === "zerg" ? particles.length - 1 - index : index;
}

export function particleInk(kind: keyof typeof hues, index: (typeof particles)[number], dark: boolean) {
  const scale = palette[hues[kind][index]];

  return scale[dark ? 400 : 600];
}
