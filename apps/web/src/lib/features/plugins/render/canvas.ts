import { onVisualThemeChange } from "#lib/features/visuals/visual-theme.ts";
import { observeActivity } from "#lib/shared/activity.ts";
import type { PluginScene } from "../contract.ts";
import { drawScene, readScenePalette } from "./draw-scene.ts";
import { createCanvasImages } from "./raster-assets.ts";

const MAX_DPR = 2;
const MAX_AXIS = 2048;
const MAX_PIXELS = 1920 * 1080;
const PAINT_INTERVAL = 1000 / 30;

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

export function mountPluginCanvas(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");

  if (!context) return;

  const images = createCanvasImages(requestPaint);
  let scene: PluginScene | undefined;
  let palette = readScenePalette(canvas);
  let size = { width: 0, height: 0 };
  let active = false;
  let visible = false;
  let reduceMotion = false;
  let sceneAssets: ReadonlyMap<string, Blob>;
  let frame: number | undefined;
  let lastPaint = -Infinity;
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

  function paint() {
    frame = undefined;

    if (!scene || !context || !visible) return;

    const now = performance.now();

    if (now - lastPaint < PAINT_INTERVAL) {
      requestPaint();

      return;
    }

    lastPaint = now;
    resizeBacking(canvas, size.width, size.height);

    const moving = drawScene(context, scene, size, reduceMotion ? 0 : elapsed + now - startedAt, palette, images.get);

    if (moving && !reduceMotion) requestPaint();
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
    update(next: PluginScene, assets: ReadonlyMap<string, Blob>, reduced: boolean) {
      if (scene !== next || reduceMotion !== reduced) resetMotion();

      scene = next;
      sceneAssets = assets;
      reduceMotion = reduced;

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
      images.dispose();
      resizeBacking(canvas, 0, 0);
    },
  };
}
