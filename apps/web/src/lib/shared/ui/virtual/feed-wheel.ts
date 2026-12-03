import { on } from "svelte/events";
import type { ScrollIntent } from "./scroll.ts";

/** The native scrollbar can move the feed before the listener sees a wheel event. */
export function listenFeedWheel(scroller: HTMLElement, intent: ScrollIntent, onwheel: (event: WheelEvent) => void) {
  const controller = new AbortController();
  const options = { passive: true, signal: controller.signal };

  const update = (event: PointerEvent) => {
    intent.scrollbarHovered =
      event.target === scroller && event.offsetX >= scroller.clientWidth && event.offsetX < scroller.offsetWidth;
  };

  const clear = () => {
    intent.scrollbarHovered = false;
  };

  const removeWheel = on(scroller, "wheel", onwheel, { passive: true });
  scroller.addEventListener("pointerenter", update, options);
  scroller.addEventListener("pointermove", update, options);
  scroller.addEventListener("pointerleave", clear, options);

  return () => {
    removeWheel();
    controller.abort();
    clear();
  };
}
