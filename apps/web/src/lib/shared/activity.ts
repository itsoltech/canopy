import type { Attachment } from "svelte/attachments";

interface Activity {
  visible: boolean;
  update: (active: boolean) => void;
}

const activities = new Map<Element, Activity>();
const focusedElements = new Set<Element>();
let observer: IntersectionObserver | undefined;
let windowFocused = true;

function syncFocus(focused: boolean): void {
  windowFocused = focused;

  for (const element of focusedElements) {
    if (focused) element.removeAttribute("data-motion-unfocused");
    else element.setAttribute("data-motion-unfocused", "true");
  }
}

const onWindowFocus = () => syncFocus(true);
const onWindowBlur = () => syncFocus(false);

export function refreshActivities(): void {
  for (const [element, activity] of activities)
    activity.update(activity.visible && !document.hidden && !element.closest("[inert]"));
}

/** One observer for running decorations and clocks; clipped/overscan rows and hidden tabs do no work. */
export function observeActivity(element: Element, update: (active: boolean) => void): () => void {
  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const activity = activities.get(entry.target);

        if (!activity) continue;
        activity.visible = entry.isIntersecting;
        activity.update(activity.visible && !document.hidden && !entry.target.closest("[inert]"));
      }
    });
    document.addEventListener("visibilitychange", refreshActivities);
  }

  activities.set(element, { visible: false, update });
  update(false);
  observer.observe(element);

  return () => {
    observer?.unobserve(element);
    activities.delete(element);

    if (activities.size) return;
    observer?.disconnect();
    observer = undefined;
    document.removeEventListener("visibilitychange", refreshActivities);
  };
}

/** Pause CSS loops, including their decorative children, without a per-frame JS callback. */
export const runningAnimation: Attachment<Element> = (element) => {
  const stop = observeActivity(element, (active) => {
    element.setAttribute("data-motion-paused", String(!active));
  });

  return () => {
    stop();
    element.removeAttribute("data-motion-paused");
  };
};

/**
 * Like `runningAnimation`, and marks the element while the window is unfocused so heavy
 * GPU-masked shimmers can drop their offscreen layers when Canopy is in the background.
 */
export const focusedAnimation: Attachment<Element> = (element) => {
  const stop = runningAnimation(element);

  if (!focusedElements.size) {
    windowFocused = typeof document === "undefined" ? true : document.hasFocus();
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("blur", onWindowBlur);
  }

  focusedElements.add(element);

  if (!windowFocused) element.setAttribute("data-motion-unfocused", "true");

  return () => {
    stop?.();
    focusedElements.delete(element);
    element.removeAttribute("data-motion-unfocused");

    if (focusedElements.size) return;
    window.removeEventListener("focus", onWindowFocus);
    window.removeEventListener("blur", onWindowBlur);
  };
};
