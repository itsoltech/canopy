import { OrthographicCamera, Vector3 } from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { ModelView } from "@canopy/domain/model-view";
import { duration, smoothOut } from "#lib/shared/ui/motion.ts";
import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
import type { Drawing } from "./drawing.ts";

export function fitCamera(camera: OrthographicCamera, width: number, height: number, frame?: Drawing) {
  const scale = frame ? 0.5 / (frame.pixels * frame.radius) : 1.12 / Math.min(width, height);
  camera.right = width * scale;
  camera.top = height * scale;
  camera.left = -camera.right;
  camera.bottom = -camera.top;

  if (frame) {
    const { horizontal, vertical } = frame;
    const right = new Vector3().setComponent(horizontal.index, horizontal.direction);
    camera.up.set(0, 0, 0).setComponent(vertical.index, vertical.direction);
    camera.position.crossVectors(right, camera.up).multiplyScalar(5);
    camera.lookAt(0, 0, 0);
  }

  camera.updateProjectionMatrix();
}

const rad = Math.PI / 180;

const bearings = {
  front: [0, 0],
  right: [90, 0],
  back: [180, 0],
  left: [-90, 0],
  top: [0, 90],
  bottom: [0, -90],
  iso: [Math.atan2(3.6, 5) / rad, Math.atan2(3.2, Math.hypot(3.6, 5)) / rad],
} as const;

/** Interpolate the shortest arc. Never keep a render loop running while the model is idle. */
export function cameraMotion(camera: OrthographicCamera, controls: OrbitControls, invalidate: () => void) {
  let animation = 0;
  const stop = () => cancelAnimationFrame(animation);
  controls.addEventListener("start", stop);

  function move(command: ModelView, animate: boolean, destination = new Vector3()) {
    if (!command.view && command.azimuth === undefined && command.elevation === undefined && command.zoom === undefined)
      return;
    stop();
    const target = controls.target.clone();
    const start = camera.position.clone().sub(target);
    const length = start.length();
    const from = Math.atan2(start.x, -start.y);
    const incline = Math.atan2(start.z, Math.hypot(start.x, start.y));
    const preset = command.view && bearings[command.view];
    const angle = (command.azimuth ?? preset?.[0] ?? from / rad) * rad - from;
    const arc = Math.atan2(Math.sin(angle), Math.cos(angle));
    const tilt = (command.elevation ?? preset?.[1] ?? incline / rad) * rad - incline;
    const zoom = camera.zoom;
    const delta = (command.zoom ?? zoom) - zoom;
    const begin = performance.now();
    const ms = !animate || motionPreferences.reduced ? 0 : duration("very-slow");

    function step(time: number) {
      const t = ms ? Math.min(1, Math.max(0, (time - begin) / ms)) : 1;
      const progress = smoothOut(t);
      const azimuth = from + progress * arc;
      const elevation = incline + progress * tilt;
      const radius = length * Math.cos(elevation);
      controls.target.lerpVectors(target, destination, progress);
      camera.position
        .set(radius * Math.sin(azimuth), -radius * Math.cos(azimuth), length * Math.sin(elevation))
        .add(controls.target);
      camera.zoom = zoom + delta * progress;
      camera.updateProjectionMatrix();
      controls.update();
      invalidate();

      if (t < 1) animation = requestAnimationFrame(step);
    }

    step(begin);
  }

  return { move, stop };
}
