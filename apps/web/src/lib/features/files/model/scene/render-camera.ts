import { OrthographicCamera, Vector2, Vector3, type Box3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { ModelView } from "@canopy/domain/model-view";
import { cameraMotion } from "../camera.ts";
import type { SceneEvents } from "./types.ts";

type Pick = (point: Vector2, camera: OrthographicCamera, bounds: DOMRect) => void;

function listenForPick(canvas: HTMLCanvasElement, camera: OrthographicCamera, pick: Pick) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let start: PointerEvent | undefined;

  function down(event: PointerEvent) {
    start = event.isPrimary && event.button === 0 && !event.shiftKey ? event : undefined;
  }

  function cancel() {
    start = undefined;
  }

  function moved(event: PointerEvent) {
    if (start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 5) cancel();
  }

  function up(event: PointerEvent) {
    moved(event);

    if (!start || start.pointerId !== event.pointerId) return;
    const elapsed = event.timeStamp - start.timeStamp;
    cancel();

    if (elapsed > 500) return;
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    pick(new Vector2(2 * x - 1, 1 - 2 * y), camera, bounds);
  }

  canvas.addEventListener("pointerdown", down, options);
  canvas.addEventListener("pointermove", moved, options);
  canvas.addEventListener("pointercancel", cancel, options);
  canvas.addEventListener("pointerup", up, options);

  return () => controller.abort();
}

export function previewCamera(canvas: HTMLCanvasElement, invalidate: () => void, pick: Pick) {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
  camera.up.set(0, 0, 1);
  camera.position.set(3.6, -5, 3.2);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = 0.25;
  controls.maxZoom = 50;
  controls.zoomToCursor = true;
  controls.saveState();
  const motion = cameraMotion(camera, controls, invalidate);
  const unlisten = listenForPick(canvas, camera, pick);
  let changed = true;

  function update() {
    changed = true;
    invalidate();
  }

  controls.addEventListener("change", update);

  function zoom(direction: number) {
    motion.stop();

    if (direction > 0) controls.dollyIn(0.8);
    else controls.dollyOut(0.8);
  }

  function reset() {
    motion.stop();
    controls.reset();
  }

  const angle = Math.PI / 12;

  const actions = new Map<string, () => void>([
    ["ArrowLeft", () => controls.rotateLeft(angle)],
    ["ArrowRight", () => controls.rotateLeft(-angle)],
    ["ArrowUp", () => controls.rotateUp(angle)],
    ["ArrowDown", () => controls.rotateUp(-angle)],
    ["+", () => zoom(1)],
    ["=", () => zoom(1)],
    ["-", () => zoom(-1)],
    ["Home", reset],
  ]);

  function keydown(event: KeyboardEvent) {
    const action = actions.get(event.key);

    if (!action || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    motion.stop();
    action();
  }

  let pending: { command: ModelView; animate: boolean } | undefined;

  function move(command: ModelView, animate: boolean) {
    pending = undefined;

    if (!command.focus) return motion.move(command, animate);

    // directScene resolves focus immediately after move. Combine both into one transition,
    // falling back to the requested bearing alone if no node matched.
    const request = { command, animate };
    pending = request;

    queueMicrotask(() => {
      if (pending !== request) return;
      pending = undefined;
      motion.move(command, animate);
    });
  }

  function focus(box: Box3) {
    const zoom = Math.max(controls.minZoom, Math.min(20, 2 / box.getSize(new Vector3()).length()));

    if (pending) {
      const { command, animate } = pending;
      pending = undefined;
      motion.move({ ...command, zoom: command.zoom ?? zoom }, animate, box.getCenter(new Vector3()));

      return;
    }

    motion.stop();
    camera.position.sub(controls.target);
    box.getCenter(controls.target);
    camera.position.add(controls.target);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    controls.update();
    update();
  }

  return {
    camera,
    focus,
    zoom,
    reset,
    keydown,
    move,
    enableZoom(enabled: boolean) {
      controls.enableZoom = enabled;
    },
    projectAxes(publish: SceneEvents["axes"]) {
      if (!changed) return;
      changed = false;
      const view = camera.matrixWorldInverse.elements;
      publish(["X", "Y", "Z"].map((name, i) => ({ name, x: view[i * 4]!, y: -view[i * 4 + 1]! })));
    },
    dispose() {
      pending = undefined;
      unlisten();
      motion.stop();
      controls.removeEventListener("change", update);
      controls.dispose();
    },
  };
}
