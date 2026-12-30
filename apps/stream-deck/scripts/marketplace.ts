import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import type { DeckSnapshot } from "@canopy/ui/stream-deck";
import type { DeckKey } from "../src/catalog.ts";
import { keyImage } from "../src/image.ts";

const output = resolve(import.meta.dir, "../dist/marketplace");
const brand = resolve(import.meta.dir, "../../../design/brand");
const wordmark = readFileSync(join(brand, "canopy-wordmark-inverse.svg"), "utf8");

const sample: DeckSnapshot = {
  activity: { working: 6, approval: 2, answer: 3, completed: 8, failed: 1 },
  workers: 5,
  online: 4,
  limits: { codex: 72, claude: 38, grok: 53, antigravity: 90 },
  tokens: 1640780,
  cost: 8.42,
};

function inline(svg: string) {
  return svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("</svg>"));
}

function key(id: DeckKey, x: number, y: number, size: number) {
  return `<g transform="translate(${x} ${y}) scale(${size / 144})">
    <rect x="-5" y="-3" width="154" height="156" rx="19" fill="#06100f"/>
    <rect x="-2" y="-2" width="148" height="148" rx="16" fill="#43534d"/>
    <g clip-path="url(#face)">${inline(keyImage(id, sample))}</g>
  </g>`;
}

function line(label: string, y: number, size: number, color: string) {
  return `<text x="128" y="${y}" font-family="Arial, sans-serif" font-size="${size}" font-weight="bold" letter-spacing="-2" fill="${color}">${label}</text>`;
}

async function cover(file: string, labels: string[], keys: DeckKey[], accent: string) {
  const title = labels.length
    ? `<g transform="translate(128 130) scale(.5)">${inline(wordmark)}</g>` +
      labels.map((label, index) => line(label, 470 + index * 114, 94, index ? accent : "#f4f9ef")).join("")
    : `<g transform="translate(128 310) scale(1.33)">${inline(wordmark)}</g>` +
      line("AI agents on your keys", 632, 54, "#f4f9ef");

  const cols = keys.length / 2;
  const step = cols === 3 ? 272 : 334;

  const group = keys
    .map((id, i) =>
      key(id, 1392 + ((i % cols) - cols / 2) * step + 14, 480 + (Math.floor(i / cols) - 1) * step + 14, step - 28),
    )
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="960">
    <defs>
      <clipPath id="face"><rect width="144" height="144" rx="14"/></clipPath>
      <radialGradient id="light" cx="73%" cy="47%" r="74%">
        <stop stop-color="${accent}" stop-opacity=".35"/><stop offset="1" stop-color="#0e241c" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="1920" height="960" fill="#103426"/>
    <rect width="1920" height="960" fill="url(#light)"/>
    ${[530, 615, 700].map((r) => `<circle cx="1392" cy="480" r="${r}" fill="none" stroke="${accent}" stroke-opacity=".14" stroke-width="2"/>`).join("")}
    ${title}${group}
  </svg>`;

  await sharp(Buffer.from(svg))
    .png()
    .toFile(join(output, file + ".png"));
}

mkdirSync(output, { recursive: true });

await sharp(join(brand, "app-icons/canopy-stable.svg"), { density: 288 })
  .resize(288)
  .png()
  .toFile(join(output, "icon.png"));

await cover("thumbnail", [], ["new", "working", "approval", "answer", "codex", "cost"], "#83ebba");

await cover("01-work", ["Find the next", "question"], ["approval", "answer", "completed", "failed"], "#ffca6c");

await cover("02-usage", ["Check limits", "and usage"], ["codex", "claude", "tokens", "cost"], "#83caff");

await cover(
  "03-shortcuts",
  ["Open a new", "thread"],
  ["show", "new", "commands", "decisions", "activity", "automations"],
  "#83ebba",
);
