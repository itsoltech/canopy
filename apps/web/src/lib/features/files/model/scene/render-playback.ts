import { AnimationMixer, LoopOnce, LoopRepeat, type AnimationAction } from "three";
import type { Playback, SceneData, SceneEvents } from "./types.ts";

export function animationPlayer({ root, clips }: SceneData, publish: SceneEvents["playback"]) {
  const mixer = new AnimationMixer(root);
  let clip = 0;
  let action: AnimationAction | undefined;
  let reported = 0;

  function report(now: number) {
    if (!action) return;
    reported = now;
    publish({
      clip,
      time: action.time,
      playing: action.isRunning(),
      speed: action.timeScale,
      loop: action.loop === LoopRepeat,
    });
  }

  function playback(update: Partial<Playback>) {
    const next = update.clip ?? clip;
    const source = clips[next];

    if (!source) return;
    const playing = update.playing ?? action?.isRunning() ?? false;
    const loop = update.loop ?? action?.loop !== LoopOnce;
    const speed = update.speed ?? action?.timeScale ?? 1;

    if (!action || next !== clip) {
      action?.stop();
      clip = next;
      action = mixer.clipAction(source).reset().play();
      action.clampWhenFinished = true;
    }

    action.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
    action.timeScale = speed;
    action.paused = !playing || source.duration <= 0;

    // Sampling with a zero delta also allows seeking to the very last frame of a looping clip.
    if (update.time !== undefined) action.time = Math.max(0, Math.min(source.duration, update.time));
    else if (update.playing && action.time >= source.duration) action.time = 0;
    mixer.update(0);
    report(performance.now());
  }

  playback({});

  return {
    playback,
    tick(delta: number, now: number) {
      if (!action?.isRunning()) return false;
      mixer.update(delta);
      const playing = action.isRunning();

      if (!playing || now - reported >= 80) report(now);

      return playing;
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
    },
  };
}

/** A hidden canvas freezes the playhead. Restart the clock on the first frame back in view. */
export function renderFrames(canvas: HTMLCanvasElement, draw: (delta: number, now: number) => boolean) {
  let visible = false;
  let sized = false;
  let previous = 0;
  let frame = 0;

  function invalidate() {
    if (!frame && sized && visible && !document.hidden) frame = requestAnimationFrame(render);
  }

  function render(now: number) {
    frame = 0;
    const playing = draw(previous ? (now - previous) / 1000 : 0, now);
    previous = playing ? now : 0;

    if (playing) invalidate();
  }

  function refresh() {
    cancelAnimationFrame(frame);
    frame = 0;
    previous = 0;
    invalidate();
  }

  const observer = new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting ?? false;
    refresh();
  });

  observer.observe(canvas);
  document.addEventListener("visibilitychange", refresh);

  return {
    invalidate,
    resize(active: boolean) {
      sized = active;

      if (active) invalidate();
      else refresh();
    },
    dispose() {
      sized = false;
      refresh();
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
    },
  };
}
