import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { publishPreview } from "./publish.ts";

const temp = tempDirs();

const metadata = {
  composition: "Overture",
  fps: 24,
  width: 1920,
  height: 1080,
  durationInFrames: 240,
  from: 60,
  to: 144,
  layers: "detected",
} as const;

function stage(root: string, name: string) {
  const folder = join(root, name);
  mkdirSync(folder);
  const video = join(folder, "render.mp4");
  const layers = join(folder, "layers.jsonl");
  writeFileSync(video, name);

  return { folder, video, layers };
}

test("a missing layer file during publication keeps the last playable revision and leaves no orphaned video", () => {
  const root = temp("canopy-creative-publish-");
  const path = join(root, "preview.creative.json");
  const first = stage(root, "first");
  const interrupted = stage(root, "interrupted");
  const next = stage(root, "next");
  writeFileSync(first.layers, "");
  writeFileSync(next.layers, "");
  const { revision } = publishPreview(path, first, metadata);
  const original = readFileSync(path, "utf8");
  const files = readdirSync(root).sort();

  expect(() => publishPreview(path, interrupted, metadata)).toThrow(/ENOENT/);
  expect(readFileSync(path, "utf8")).toBe(original);
  expect(readdirSync(root).sort()).toEqual(files);
  expect(publishPreview(path, next, metadata).previous).toBe(revision);
  expect(readFileSync(join(root, `creative-${revision}.creative.json`), "utf8")).toBe(original);
  expect(readFileSync(join(root, `creative-${revision}.mp4`), "utf8")).toBe("first");
});

test("a preview never removes an unrelated file at the publication lock path", () => {
  const root = temp("canopy-creative-lock-");
  const lock = join(root, ".creative-preview.lock");
  writeFileSync(lock, "unrelated");
  const render = stage(root, "cut");
  writeFileSync(render.layers, "");

  expect(() => publishPreview(join(root, "cut.creative.json"), render, metadata)).toThrow(
    "lock path is already in use",
  );
  expect(readFileSync(lock, "utf8")).toBe("unrelated");
});
