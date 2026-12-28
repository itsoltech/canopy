import type { Attachment } from "svelte/attachments";
import type { SizeIndex } from "./size-index.ts";
import type { FeedViewport } from "./viewport.ts";

/** Observe content independently of the scroller; publish its usable viewport height with each batch. */
function feedObserver(
  index: SizeIndex,
  read: () => {
    positions: ReadonlyMap<string, number>;
    sized: readonly { group: string }[];
    scroller: HTMLElement | undefined;
  },
  measured: WeakSet<HTMLElement>,
  publish: (viewport: number | undefined, resized: boolean) => void,
): ResizeObserver | undefined {
  if (typeof ResizeObserver === "undefined") return;

  return new ResizeObserver((entries) => {
    const { positions, sized, scroller } = read();
    let viewport: number | undefined;
    let resized = false;

    for (const entry of entries) {
      const target = entry.target;

      if (!(target instanceof HTMLElement)) continue;

      if (target === scroller) viewport = target.clientHeight;
      else if (target.dataset.key) {
        const at = positions.get(target.dataset.key);
        const meta = at === undefined ? undefined : sized[at];

        if (meta) {
          const size = entry.borderBoxSize[0]?.blockSize ?? target.offsetHeight;

          if (index.measure(target.dataset.key, meta.group, size)) resized = true;
          measured.add(target);
        }
      }
    }

    publish(viewport, resized);
  });
}

/** Keeps a mounted row's element by its `data-key` and measures it while it is mounted. */
export const rowAttachment =
  (elements: Map<string, HTMLElement>, observer: ResizeObserver | undefined): Attachment<HTMLElement> =>
  (element) => {
    const rowKey = element.dataset.key ?? "";
    elements.set(rowKey, element);
    observer?.observe(element);

    return () => {
      observer?.unobserve(element);

      if (elements.get(rowKey) === element) elements.delete(rowKey);
    };
  };

/** Publishes the rows between `top` and `top + height` on the next animation frame; returns its cancel. */
export function publishViewport(
  index: SizeIndex,
  top: number,
  height: number,
  callback: ((viewport: FeedViewport) => void) | undefined,
): (() => void) | undefined {
  if (!callback || height <= 0) return undefined;

  const frame = requestAnimationFrame(() => {
    const [start, end] = index.range(top, top + height);
    callback({ start, end, height });
  });

  return () => cancelAnimationFrame(frame);
}

/** Mount the scroller and list together; seed the viewport before the observer's first frame. */
export function observeFeed(
  observer: ResizeObserver | undefined,
  scroller: HTMLElement | undefined,
  list: HTMLElement | undefined,
  footer: HTMLElement | undefined,
  seed: (scroller: HTMLElement) => void,
) {
  if (!observer || !scroller || !list || !footer) return;
  seed(scroller);

  for (const element of [scroller, list]) observer.observe(element);

  return () => {
    for (const element of [scroller, list]) observer.unobserve(element);
  };
}

/** Batch observer state into one frame; synchronous settling still keeps the current rows anchored. */
export class FeedMeasurements {
  viewport = 0;
  readonly #measured = new WeakSet<HTMLElement>();
  #frame = 0;
  readonly observer: ResizeObserver | undefined;

  constructor(
    index: SizeIndex,
    read: () => {
      positions: ReadonlyMap<string, number>;
      sized: readonly { group: string }[];
      scroller: HTMLElement | undefined;
      list: HTMLElement | undefined;
    },
    settle: (unchanged: boolean) => void,
    publish: (size: { viewport: number; gutter: number; listTop: number }) => void,
  ) {
    let gutter = 0;
    let listTop = 0;

    this.observer = feedObserver(index, read, this.#measured, (height, resized) => {
      const unchanged = !resized && this.#frame === 0 && (height === undefined || height === this.viewport);
      this.viewport = height ?? this.viewport;
      // Layout is current in ResizeObserver. Reading these in the next frame forces another
      // layout on every step of a sidebar animation, before the browser processes that frame.
      const { scroller, list } = read();
      gutter = scroller ? scroller.offsetWidth - scroller.clientWidth : 0;
      listTop =
        scroller && list
          ? list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
          : 0;

      settle(unchanged);
      this.#frame ||= requestAnimationFrame(() => {
        this.#frame = 0;
        publish({ viewport: this.viewport, gutter, listTop });
      });
    });
  }

  hasMeasured(element: HTMLElement | undefined): boolean {
    // Pending changes to row heights and padding must reach the virtual window before opening.
    return this.#frame === 0 && element !== undefined && this.#measured.has(element);
  }

  dispose() {
    this.observer?.disconnect();
    cancelAnimationFrame(this.#frame);
  }
}
