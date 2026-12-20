import type { Attachment } from "svelte/attachments";

interface Activity {
  visible: boolean;
  update: (active: boolean) => void;
}

const activities = new Map<Element, Activity>();
const focusListeners = new Set<(focused: boolean) => void>();
let observer: IntersectionObserver | undefined;
let windowFocused = true;

function syncFocus(focused: boolean): void {
  windowFocused = focused;

  for (const listener of focusListeners) listener(focused);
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

/** Focus controls decoration only. Clocks and data subscriptions still follow visibility. */
export function watchWindowFocus(listener: (focused: boolean) => void): () => void {
  if (!focusListeners.size) {
    windowFocused = document.hasFocus();
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("blur", onWindowBlur);
  }

  focusListeners.add(listener);
  listener(windowFocused);

  return () => {
    focusListeners.delete(listener);

    if (focusListeners.size) return;
    window.removeEventListener("focus", onWindowFocus);
    window.removeEventListener("blur", onWindowBlur);
  };
}

/** Pause decorative loops outside the viewport or focus. Shimmers also release their masked layers. */
export const runningAnimation: Attachment<Element> = (element) => {
  let visible = false;
  const sync = () => element.setAttribute("data-motion-paused", String(!visible || !windowFocused));

  const stopFocus = watchWindowFocus((focused) => {
    if (focused) element.removeAttribute("data-motion-unfocused");
    else element.setAttribute("data-motion-unfocused", "true");
    sync();
  });

  const stop = observeActivity(element, (active) => {
    visible = active;
    sync();
  });

  return () => {
    stop();
    stopFocus();
    element.removeAttribute("data-motion-paused");
    element.removeAttribute("data-motion-unfocused");
  };
};
