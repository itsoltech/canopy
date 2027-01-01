import { canopyTree } from "@canopy/ui/canopy-tree";
import { icons } from "@canopy/ui/icons";
import type { DeckSnapshot } from "@canopy/ui/stream-deck";
import { keys, red, type DeckKey } from "./catalog.ts";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const gray = "#a3b0ae";

export function glyph(key: DeckKey, size: number, x = 0, y = 0, color = "#ffffff") {
  const { icon } = keys[key];

  if (icon === "tree")
    return `<g transform="translate(${x} ${y}) scale(${size / 166}) translate(-4 12.5)"><path fill="${color}" fill-rule="evenodd" d="${canopyTree.outline}"/></g>`;

  return `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[icon].map((path) => `<path d="${path}"/>`).join("")}</g>`;
}

export function svg(size: number, contents: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${contents}</svg>`;
}

function text(value: string, y: number, size: number, color: string) {
  return `<text x="72" y="${y}" text-anchor="middle" fill="${color}" font-family="Arial, sans-serif" font-weight="bold" font-size="${size}">${value}</text>`;
}

function meter(value: number, color: string) {
  return `<rect x="18" y="24" width="108" height="10" rx="5" fill="#39433f"/><rect x="18" y="24" width="${1.08 * value}" height="10" rx="5" fill="${color}"/>`;
}

function metric(key: DeckKey, data: DeckSnapshot) {
  switch (key) {
    case "workers":
      return {
        value: `${compact.format(data.online)}/${compact.format(data.workers)}`,
        color: data.online < data.workers ? red : keys[key].color,
      };
    case "claude":
    case "codex":
    case "grok":
    case "antigravity": {
      const percent = data.limits[key];

      if (percent === null) return { value: "—", color: gray };

      return { value: `${Math.round(percent)}%`, color: percent <= 10 ? red : keys[key].color, percent };
    }

    case "cost":
    case "tokens": {
      const amount = data[key];

      if (amount === null) return { value: "—", color: gray };

      const value =
        key === "tokens"
          ? compact.format(amount)
          : amount >= 1000
            ? `$${compact.format(amount)}`
            : currency.format(amount);

      return { value, color: keys[key].color };
    }

    case "approval":
    case "answer":
    case "working":
    case "completed":
    case "failed":
      return { value: compact.format(data.activity[key]), color: data.activity[key] ? keys[key].color : gray };
    default:
      return;
  }
}

/** All labels come from the catalog, and the only dynamic text comes from validated numbers. */
export function keyImage(key: DeckKey, data?: DeckSnapshot | null) {
  const { label, color } = keys[key];
  const background = '<rect width="144" height="144" fill="#101c1b"/>';
  const footer = text(label, 130, Math.min(21, 182 / label.length), "#f2faf6");

  if (data === null)
    return svg(144, background + glyph(key, 40, 52, 12, gray) + text("Offline", 92, 33, gray) + footer);
  const reading = data && metric(key, data);

  if (!reading) return svg(144, background + glyph(key, 76, 34, 20, color) + footer);

  const mark =
    reading.percent === undefined ? glyph(key, 38, 53, 8, reading.color) : meter(reading.percent, reading.color);

  const value = text(
    reading.value,
    reading.value.length > 4 ? 87 : 94,
    Math.min(57, 162 / reading.value.length),
    reading.color,
  );

  return svg(144, background + mark + value + footer);
}
