import { Scene, WebGLRenderer } from "three";
import { fitCamera } from "../camera.ts";
import { previewCamera } from "./render-camera.ts";
import { previewLighting } from "./render-lighting.ts";
import { previewMaterials } from "./render-materials.ts";
import { frameModel, modelBounds, modelGraph } from "./render-model.ts";
import { animationPlayer, renderFrames } from "./render-playback.ts";
import { rigOverlay } from "./render-rig.ts";
import type { SceneEvents, SceneReader, SceneViewer } from "./types.ts";

export async function mountScene(
  canvas: HTMLCanvasElement,
  read: SceneReader,
  events: SceneEvents,
  signal: AbortSignal,
): Promise<SceneViewer> {
  signal.throwIfAborted();
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  const cleanups: (() => void)[] = [];
  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    canvas.removeEventListener("webglcontextlost", dispose);

    for (const cleanup of cleanups.reverse()) cleanup();
    renderer.dispose();
    // Refresh can immediately reuse the same canvas and context.
    queueMicrotask(() => {
      if (!canvas.isConnected) renderer.forceContextLoss();
    });
  }

  signal.addEventListener("abort", dispose);
  canvas.addEventListener("webglcontextlost", dispose);

  try {
    const data = await read(renderer, signal);

    if (disposed) {
      data.dispose();
      signal.throwIfAborted();
      throw new Error("Graphics context lost");
    }

    cleanups.push(() => data.dispose());
    const player = animationPlayer(data, events.playback);
    cleanups.push(player.dispose);
    const model = modelGraph(data);
    const { pivot, floor } = frameModel(data.root);
    const scene = new Scene();
    scene.add(pivot);
    const lighting = previewLighting(scene, renderer, floor);
    const materials = previewMaterials(model.meshes);
    const rig = rigOverlay(scene, pivot, model.bones);
    cleanups.push(lighting.dispose, materials.dispose, rig.dispose);
    let poseChanged = true;

    const frames = renderFrames(canvas, (delta, now) => {
      try {
        const playing = player.tick(delta, now);
        rig.update(playing, poseChanged);
        poseChanged = playing;
        lighting.prepare();
        renderer.render(scene, view.camera);
        view.projectAxes(events.axes);

        return playing;
      } catch (error) {
        dispose();
        throw error;
      }
    });

    cleanups.push(frames.dispose);

    const view = previewCamera(canvas, frames.invalidate, (point, camera, bounds) => {
      const bone = rig.pick(point, camera, bounds);
      const id = bone ? model.ids.get(bone) : model.pick(point, camera);
      events.select(id ?? 0);
    });

    cleanups.push(view.dispose);

    return {
      info: model.info,
      move: view.move,
      keydown: view.keydown,
      reset: view.reset,
      zoom: view.zoom,
      enableZoom: view.enableZoom,
      focus(id) {
        const node = model.objects[id - 1];

        if (!node) return;
        pivot.updateMatrixWorld();
        view.focus(modelBounds(node));
      },
      resize(width, height) {
        frames.resize(width > 0 && height > 0);

        if (!width || !height) return;
        fitCamera(view.camera, width, height);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, Math.sqrt(4_000_000 / (width * height))));
        renderer.setSize(width, height, false);
      },
      appearance(options) {
        const selected = model.visibility(options);
        lighting.apply(options);
        materials.apply(options, selected);
        rig.show(options.rig, selected);
        frames.invalidate();
      },
      playback(update) {
        player.playback(update);
        poseChanged = true;
        frames.invalidate();
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
