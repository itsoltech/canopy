import { FEED_END_THRESHOLD } from "./scroll.ts";

/**
 * The feed's scroll height between settles. Without overflow the end is on screen even for a reader not
 * following it. Rows that shrank until the end is on screen (a fold closed) bring that reader back to it;
 * growth never does: a fold that opens grows towards the end, and its header keeps its place.
 */
export class FeedExtent {
  overflows = $state(true);
  /** The end of the last row is on screen above the composer (no "Jump to latest" then). */
  endVisible = $state(true);
  private height = 0;

  /** Measures the rows at a settle: whether the reader follows the end now (still, or back at it). */
  follows({ scrollTop, scrollHeight, clientHeight }: HTMLElement, following: boolean, manualOpen = false): boolean {
    const shrank = scrollHeight < this.height - 0.5;
    this.height = scrollHeight;
    this.overflows = scrollHeight - clientHeight > FEED_END_THRESHOLD;

    // A closing fold passes through the reader's scroll threshold while still moving.
    // Resume only when pinning would no longer pull the header up for the last few frames.
    return following || (!manualOpen && shrank && scrollHeight - scrollTop - clientHeight < 1);
  }

  /** Keeps a following reader at the end. */
  pin(scroller: HTMLElement, setTop: (top: number) => void) {
    const end = scroller.scrollHeight - scroller.clientHeight;

    if (Math.abs(scroller.scrollTop - end) >= 1) setTop(end);
  }

  /**
   * Tracks `endVisible`. `sentinel` is the list's last pixel (1px tall, pulled up by 1px), right after the rows:
   * an unmounted last row leaves the list's bottom padding in front of it, so it counts as off screen. The root
   * ends at the composer's visible edge (`edge`, footer-edge.ts), so a row covered by up to 1px still counts.
   */
  watchEnd(scroller: HTMLElement, sentinel: HTMLElement, edge: number): () => void {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);

        if (entry) this.endVisible = entry.isIntersecting;
      },
      { root: scroller, rootMargin: `0px 0px ${-edge}px 0px` },
    );

    observer.observe(sentinel);

    return () => observer.disconnect();
  }
}
