import { createContext, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";

const REFRESH_THROTTLE_MS = 120;

/** One scroll-driven measurement queue for images and animation loops in the mounted list window. */
export class Viewport {
  constructor(readonly measureWithin?: (view: ComponentRef<typeof View>, report: (visible: boolean) => void) => void) {}

  #readers = new Set<() => void>();
  #frame: number | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #lastRun = 0;

  register(read: () => void) {
    this.#readers.add(read);
    this.refresh();

    return () => {
      this.#readers.delete(read);

      if (!this.#readers.size) {
        if (this.#frame !== undefined) {
          cancelAnimationFrame(this.#frame);
          this.#frame = undefined;
        }

        if (this.#timer !== undefined) {
          clearTimeout(this.#timer);
          this.#timer = undefined;
        }
      }
    };
  }

  #scheduleFrame() {
    if (this.#frame !== undefined || !this.#readers.size) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#lastRun = Date.now();

      for (const read of this.#readers) read();
    });
  }

  refresh = () => {
    if (this.#frame !== undefined || this.#timer !== undefined || !this.#readers.size) return;
    const elapsed = Date.now() - this.#lastRun;

    if (elapsed >= REFRESH_THROTTLE_MS) {
      this.#scheduleFrame();

      return;
    }

    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#scheduleFrame();
    }, REFRESH_THROTTLE_MS - elapsed);
  };
}

export const ViewportContext = createContext<Viewport | null>(null);
const DisclosureVisibility = createContext(true);

export function useVisibility() {
  return useContext(DisclosureVisibility);
}

/** Retained accordion bodies stop clocks and decorative loops while clipped closed. */
export function VisibilityScope({ visible, children }: { visible: boolean; children: ReactNode }) {
  const parent = useContext(DisclosureVisibility);

  return <DisclosureVisibility.Provider value={parent && visible}>{children}</DisclosureVisibility.Provider>;
}

/** Outside a timeline, mounted controls are eligible immediately. No continuous JS/rAF loop. */
export function useViewportVisibility(enabled = true) {
  const viewport = useContext(ViewportContext);
  const disclosed = useVisibility();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const { height, width } = useWindowDimensions();
  const [visible, setVisible] = useState(!viewport);

  useEffect(() => {
    if (!enabled || !viewport || !disclosed) return;
    let active = true;

    const unregister = viewport.register(() => {
      const view = ref.current;

      if (!view) return;

      const report = (inBounds: boolean) => {
        if (active) setVisible(inBounds);
      };

      if (viewport.measureWithin) viewport.measureWithin(view, report);
      else
        view.measureInWindow((x, y, w, h) =>
          report(w > 0 && h > 0 && x < width && x + w > 0 && y < height && y + h > 0),
        );
    });

    return () => {
      active = false;
      unregister();
    };
  }, [enabled, viewport, height, width, disclosed]);

  return {
    ref,
    visible: disclosed && (!enabled || !viewport || visible),
    onLayout: enabled && disclosed ? viewport?.refresh : undefined,
  };
}
