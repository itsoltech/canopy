import { onVisualThemeChange } from "#lib/features/visuals/visual-theme.ts";
import { observeActivity } from "#lib/shared/activity.ts";
import { MAX_PLUGIN_CANVAS_FRAME_RATE, type PluginScene } from "../contract.ts";
import { drawScene, readScenePalette } from "./draw-scene.ts";
import { createCanvasImages } from "./raster-assets.ts";

const MAX_DPR = 2;
const MAX_AXIS = 2048;
const MAX_PIXELS = 1920 * 1080;
const DEFAULT_FRAME_RATE = 30;
const FRAME_CLOCK_TOLERANCE_MS = 0.5;

// Only one visibly animating canvas in a window can exceed the default rate.
let fastCanvas: { element: HTMLCanvasElement; interactive: boolean } | undefined;

function resizeBacking(canvas: HTMLCanvasElement, width: number, height: number) {
  const scale =
    width > 0 && height > 0
      ? Math.min(
          window.devicePixelRatio || 1,
          MAX_DPR,
          MAX_AXIS / width,
          MAX_AXIS / height,
          Math.sqrt(MAX_PIXELS / (width * height)),
        )
      : 0;

  const backingWidth = Math.max(1, Math.floor(width * scale));
  const backingHeight = Math.max(1, Math.floor(height * scale));

  if (canvas.width !== backingWidth) canvas.width = backingWidth;

  if (canvas.height !== backingHeight) canvas.height = backingHeight;
}

function paintCadence() {
  let paintRate = DEFAULT_FRAME_RATE;
  let nextPaint = -Infinity;
  let lastPaint = -Infinity;

  return (timestamp: number, rate: number) => {
    const interval = 1000 / rate;

    if (paintRate !== rate) {
      paintRate = rate;
      nextPaint = lastPaint + interval;
    }

    const tick = timestamp + FRAME_CLOCK_TOLERANCE_MS;

    if (tick < nextPaint) return false;

    // Keep the cadence on the display clock and skip deadlines missed between frames.
    nextPaint = Number.isFinite(nextPaint)
      ? nextPaint + (1 + Math.floor((tick - nextPaint) / interval)) * interval
      : timestamp + interval;
    lastPaint = timestamp;

    return true;
  };
}

export function mountPluginCanvas(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");

  if (!context) return;

  const images = createCanvasImages(requestPaint);
  const shouldPaint = paintCadence();
  let scene: PluginScene | undefined;
  let palette = readScenePalette(canvas);
  let size = { width: 0, height: 0 };
  let active = false;
  let visible = false;
  let reduceMotion = false;
  let interactive = false;
  let requestedRate = DEFAULT_FRAME_RATE;
  let sceneAssets: ReadonlyMap<string, Blob>;
  let frame: number | undefined;
  let elapsed = 0;
  let startedAt = performance.now();

  function cancelPaint() {
    if (frame === undefined) return;

    cancelAnimationFrame(frame);
    frame = undefined;
  }

  function requestPaint() {
    if (visible && frame === undefined) frame = requestAnimationFrame(paint);
  }

  function releaseFastCanvas() {
    if (fastCanvas?.element === canvas) fastCanvas = undefined;
  }

  function paint(timestamp: number) {
    frame = undefined;

    if (!scene || !context || !visible) return;

    const rate = fastCanvas?.element === canvas ? requestedRate : DEFAULT_FRAME_RATE;

    if (!shouldPaint(timestamp, rate)) {
      requestPaint();

      return;
    }

    resizeBacking(canvas, size.width, size.height);

    const now = performance.now();
    const moving = drawScene(context, scene, size, reduceMotion ? 0 : elapsed + now - startedAt, palette, images.get);

    if (!moving || reduceMotion) {
      releaseFastCanvas();

      return;
    }

    if (requestedRate > DEFAULT_FRAME_RATE && (!fastCanvas || (interactive && !fastCanvas.interactive))) {
      fastCanvas = { element: canvas, interactive };
    }

    requestPaint();
  }

  function syncVisibility() {
    const next = active && size.width > 0 && size.height > 0;

    if (next === visible) return;

    visible = next;
    const now = performance.now();

    if (visible) {
      startedAt = now;

      if (scene) images.update(scene, sceneAssets);
      requestPaint();
    } else {
      elapsed += now - startedAt;
      cancelPaint();
      releaseFastCanvas();
      images.dispose();
      resizeBacking(canvas, 0, 0);
    }
  }

  function resetMotion() {
    elapsed = 0;
    startedAt = performance.now();
    requestPaint();
  }

  const measure = new ResizeObserver(([entry]) => {
    if (!entry) return;

    const { width, height } = entry.contentRect;
    size = { width, height };
    syncVisibility();

    requestPaint();
  });

  const stopActivity = observeActivity(canvas, (value) => {
    active = value;
    syncVisibility();
  });

  const stopTheme = onVisualThemeChange(() => {
    palette = readScenePalette(canvas);
    requestPaint();
  });

  measure.observe(canvas);
  window.addEventListener("resize", requestPaint);

  return {
    update(next: PluginScene, assets: ReadonlyMap<string, Blob>, reduced: boolean, activeInteractive = false) {
      if (interactive !== activeInteractive || reduced) releaseFastCanvas();

      if (scene !== next || reduceMotion !== reduced) resetMotion();

      scene = next;
      sceneAssets = assets;
      reduceMotion = reduced;
      interactive = activeInteractive;
      requestedRate = next.frameRate ?? (interactive ? MAX_PLUGIN_CANVAS_FRAME_RATE : DEFAULT_FRAME_RATE);

      if (requestedRate === DEFAULT_FRAME_RATE) releaseFastCanvas();

      if (visible) images.update(scene, sceneAssets);
      requestPaint();
    },
    dispose() {
      measure.disconnect();
      stopActivity();
      stopTheme();
      window.removeEventListener("resize", requestPaint);
      visible = false;
      cancelPaint();
      releaseFastCanvas();
      images.dispose();
      resizeBacking(canvas, 0, 0);
    },
  };
}
