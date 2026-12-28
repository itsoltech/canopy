import { createSubscriber } from "svelte/reactivity";

const watchVisibility = createSubscriber((update) => {
  document.addEventListener("visibilitychange", update);

  return () => document.removeEventListener("visibilitychange", update);
});

/** Speculative UI work inside a Svelte effect. Hiding the page cancels the callback.
 * The effect schedules it again on return if the view still needs it. */
export function whenVisibleIdle(task: (deadline?: IdleDeadline) => void, timeout: number) {
  watchVisibility();

  if (!document.hidden) return whenIdle(task, timeout);
}

/**
 * Runs `task` once the browser is idle (at the latest after `timeout` ms), for work that can wait until
 * the page answers input: a timer where there is no `requestIdleCallback` (Safari). Returns the cancel.
 */
export function whenIdle(task: (deadline?: IdleDeadline) => void, timeout: number): () => void {
  if ("requestIdleCallback" in globalThis) {
    const id = requestIdleCallback(task, { timeout });

    return () => cancelIdleCallback(id);
  }

  const timer = setTimeout(task, Math.min(timeout, 1000));

  return () => clearTimeout(timer);
}
