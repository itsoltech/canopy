import {
  desktopPluginWidgetFrameMaxLength,
  desktopPluginWidgetRasterSize,
  desktopPluginWidgetSize,
} from "@canopy/ui/desktop";
import { onVisualThemeChange } from "#lib/features/visuals/visual-theme.ts";
import type { PluginScene } from "../contract.ts";
import { drawScene, readScenePalette } from "./draw-scene.ts";
import { createCanvasImages } from "./raster-assets.ts";

const size = { width: desktopPluginWidgetSize, height: desktopPluginWidgetSize };
const frameInterval = 125;

export function mountWidgetCanvas(canvas: HTMLCanvasElement, publish: (png: string | undefined) => void) {
  canvas.width = canvas.height = desktopPluginWidgetRasterSize;
  const context = canvas.getContext("2d");

  if (!context) return;
  const images = createCanvasImages(schedule);
  let palette = readScenePalette(canvas);
  let scene: PluginScene | undefined;
  let reduced = false;
  let startedAt = 0;
  let lastFrame = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    if (!scene || timer !== undefined) return;
    // Animation frames stop while the main window is minimized. The widget is a separate visible window.
    timer = setTimeout(paint, Math.max(0, lastFrame + frameInterval - performance.now()));
  }

  function paint() {
    timer = undefined;

    if (!scene || !context) return;
    lastFrame = performance.now();
    const moving = drawScene(context, scene, size, reduced ? 0 : lastFrame - startedAt, palette, images.get);
    const png = canvas.toDataURL("image/png");

    publish(png.length <= desktopPluginWidgetFrameMaxLength ? png : undefined);

    if (moving && !reduced) schedule();
  }

  function clear() {
    clearTimeout(timer);
    timer = undefined;
    images.dispose();
  }

  const stopTheme = onVisualThemeChange(() => {
    palette = readScenePalette(canvas);
    schedule();
  });

  return {
    update(next: PluginScene | undefined, assets: ReadonlyMap<string, Blob>, reduceMotion: boolean) {
      if (scene !== next || reduced !== reduceMotion) startedAt = performance.now();
      scene = next;
      reduced = reduceMotion;

      if (next) {
        images.update(next, assets);

        if (performance.now() - lastFrame >= frameInterval) {
          clearTimeout(timer);
          paint();
        } else schedule();
      } else {
        clear();
        publish(undefined);
      }
    },
    dispose() {
      stopTheme();
      clear();
    },
  };
}
