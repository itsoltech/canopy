import type { ThreadScrollPosition } from "@canopy/client-state/thread-scroll";
import { tick } from "svelte";
import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
import { answerStart, moveToAnswer } from "./answer-scroll.ts";
import { holdAnchor, readingKeys } from "./feed-anchor.ts";
import { FeedHandoff } from "./feed-handoff.ts";
import { focusFeedRow, handleFeedScrollKey } from "./feed-keys.ts";
import type { FeedPosition } from "./feed-position.svelte.ts";
import { FEED_END_THRESHOLD } from "./scroll.ts";
import type { NearbyRows } from "./viewport.ts";

/**
 * How the reader and the feed's callers move a VirtualFeed: reader gestures that take over from programmatic
 * scrolling, jumps to rows and to the end, and the rows a caller keeps in place while others change around them.
 */
export class FeedNavigation<T> {
  readonly #feed: FeedPosition<T>;
  readonly #handoff: FeedHandoff;

  constructor(feed: FeedPosition<T>) {
    this.#feed = feed;
    this.#handoff = new FeedHandoff(
      () => ({ scroller: feed.scroller, elements: feed.elements, memory: feed.props.scrollMemory() }),
      (value) => {
        feed.stuck = !value || !feed.extent.overflows;
        feed.anchor = value;
        feed.identifyAnchor();
      },
      () => feed.opening.save(feed.stuck, feed.anchor),
      feed.setTop,
    );
  }

  onwheel = (event: WheelEvent) => {
    const feed = this.#feed;
    this.readerGesture();

    // Scrolling up during a stream: let go at once, before the next growth pins the end again.
    if (
      event.deltaY < 0 &&
      feed.scroller &&
      feed.scroller.scrollHeight > feed.scroller.clientHeight + FEED_END_THRESHOLD
    ) {
      // A passive wheel can arrive after the native scroll. Consume that movement before the
      // window widens, or settle would apply it again to an anchor captured at the new position.
      if (feed.stuck) {
        feed.onscroll(event);

        // A wheel before the native scroll still needs a fresh anchor after a jump to latest.
        if (feed.stuck) feed.capture();
      }

      feed.stuck = false;
    }
  };

  readerGesture = () => {
    const feed = this.#feed;
    feed.endScroll.cancel();
    feed.rowTarget = undefined;
    clearTimeout(feed.rowTimer);

    if (feed.smoothUntil > 0) {
      feed.smoothUntil = 0;
      // Stop a programmatic smooth scroll at its current position before handing control back.
      feed.scroller?.scrollTo({ top: feed.scroller.scrollTop, behavior: "instant" });

      if (!feed.stuck) feed.capture();
    }

    feed.scrollIntent.gesture();
  };

  /** Page keys and Home/End on the scroll area itself (feed-keys.ts). */
  scrollKey = (event: KeyboardEvent) => {
    const feed = this.#feed;

    handleFeedScrollKey(event, feed.scroller, feed.list, this.readerGesture, (edge) => {
      const { scroller } = feed;

      if (!scroller) return;
      feed.alignedKey = undefined;

      if (edge === "End") this.#handoff.restore({ mode: "following" });
      else {
        const previous = scroller.scrollTop;
        feed.stuck = !feed.extent.overflows;
        feed.anchor = undefined;
        feed.setTop(0);

        if (previous > 0)
          feed.props.onreaderscroll()?.({
            distance: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
            up: previous,
          });
      }

      feed.schedule();
    });
  };

  jumpToLatest = (animate = false) => {
    const feed = this.#feed;

    if (!feed.scroller) return;
    feed.endScroll.cancel();
    feed.smoothUntil = 0;
    feed.rowTarget = undefined;
    clearTimeout(feed.rowTimer);
    feed.alignedKey = undefined;
    feed.props.onlatest()?.();
    feed.stuck = true;
    const distance = feed.scroller.scrollHeight - feed.scroller.scrollTop - feed.scroller.clientHeight;
    const smooth = animate && distance < feed.viewport * 2 && !motionPreferences.reduced;

    if (smooth) {
      feed.endScroll.start(feed.scroller, feed.setTop, feed.settle);
    } else feed.setTop(feed.scroller.scrollHeight);
  };

  savePosition = () => this.#handoff.save();
  restorePosition = (position: ThreadScrollPosition) => this.#handoff.restore(position);

  showsLatest = () => {
    const feed = this.#feed;

    return (
      !feed.props.loading() &&
      feed.props.ready() &&
      feed.opening.positioned &&
      feed.viewport > 0 &&
      feed.extent.endVisible &&
      (feed.stuck || !feed.extent.overflows)
    );
  };

  /** Read the positioned window above the visible footer, including the same margin on both sides. */
  nearbyRows = (margin: number): NearbyRows | undefined => {
    const feed = this.#feed;
    const height = feed.viewport - feed.footerEdge;

    if (feed.props.loading() || !feed.props.ready() || !feed.opening.positioned || height <= 0) return;
    void feed.layout;
    const top = feed.scrollTop - feed.listTop;
    const [start, end] = feed.index.range(top - margin, top + height + margin);

    return { start, end, includesListStart: top <= margin };
  };

  /** Read-only estimated/measured row offset, relative to the start of the list. */
  rowOffset = (at: number): number => (void this.#feed.layout, this.#feed.index.offset(at));

  /** Jump even to an unmounted row; measurements then keep its start exactly at the top. */
  scrollToRow = async (
    at: number,
    options: { align: "start"; smooth?: boolean } = { align: "start" },
  ): Promise<boolean> => {
    const feed = this.#feed;
    const rowKey = feed.index.keyAt(at);

    if (!feed.scroller || rowKey === undefined) return false;
    feed.endScroll.cancel();
    feed.stuck = false;
    feed.anchor = undefined;
    feed.alignedKey = rowKey;
    feed.rowTarget = rowKey;
    clearTimeout(feed.rowTimer);
    await tick();

    if (!feed.scroller || feed.rowTarget !== rowKey) return false;
    const smooth = options.smooth && !motionPreferences.reduced;
    feed.smoothUntil = smooth ? performance.now() + 1000 : 0;
    feed.scroller.scrollTo({ top: feed.listTop + feed.index.offset(at), behavior: smooth ? "smooth" : "instant" });
    feed.scrollTop = feed.scroller.scrollTop;
    // scrollend need not fire if the estimated destination was already the current position.
    feed.rowTimer = setTimeout(
      () => {
        feed.smoothUntil = 0;
        feed.settle();
      },
      smooth ? 1050 : 0,
    );

    return true;
  };

  focusRow = async (at: number) => {
    const feed = this.#feed;
    const rowKey = feed.index.keyAt(at);

    if (rowKey === undefined || !feed.scroller) return;
    feed.endScroll.cancel();
    feed.focusedKey = rowKey;
    await tick();
    focusFeedRow(feed.elements.get(rowKey), feed.scroller, feed.footerHeight);
  };

  /**
   * Scrolls to the row with this key and focuses it (e.g. "N running in background" jumping to a task);
   * the reader stops following the end. False when no row has the key.
   */
  reveal = async (rowKey: string, headerHeight = 0): Promise<boolean> => {
    const feed = this.#feed;
    const at = feed.positions.get(rowKey);

    if (at === undefined || !feed.scroller) return false;
    feed.endScroll.cancel();
    feed.rowTarget = undefined;
    feed.alignedKey = undefined;
    feed.smoothUntil = 0;
    clearTimeout(feed.rowTimer);
    feed.stuck = false;
    feed.anchor = undefined;
    // Near its estimated place first, so the window mounts it; then exactly onto it.
    const top = headerHeight + 8;
    feed.setTop(Math.max(0, feed.listTop + feed.index.offset(at) - top));
    feed.scrollTop = feed.scroller.scrollTop;
    await this.focusRow(at);

    // Keep the focused row clear of an overlay as newly mounted rows above it get measured.
    const element = feed.elements.get(rowKey);

    if (headerHeight && element && feed.focusedKey === rowKey) {
      feed.anchor = { key: rowKey, element, top };
      feed.identifyAnchor();
      feed.settle();
    }

    return true;
  };

  /** After a turn, let a following reader start an oversized answer at its first line.
   * No focus change, no movement for a short answer or a reader who scrolled away. */
  scrollRowToTop = async (rowKey: string): Promise<boolean> => {
    const feed = this.#feed;

    const target = await answerStart(() => ({
      following: feed.stuck,
      scroller: feed.scroller,
      element: feed.elements.get(rowKey),
      footer: feed.footerHeight,
    }));

    if (!target) return false;
    feed.endScroll.cancel();
    feed.stuck = false;
    feed.anchor = { key: rowKey, element: target.element, top: 8 };
    feed.identifyAnchor();
    feed.smoothUntil = moveToAnswer(target.scroller, target.top, feed.setTop);

    return true;
  };

  /**
   * The rows the reader is on: the focused one and, while they are not following the end (scrolled up),
   * the rows on screen above the footer. Empty while following the end with nothing focused.
   */
  reading = (): string[] => {
    const feed = this.#feed;

    return readingKeys(feed.elements, feed.scroller, feed.stuck, feed.focusedKey, feed.footerHeight);
  };

  /**
   * Makes this row (mounted, on screen) the one that keeps its place while the reader is scrolled up,
   * e.g. before rows are inserted above it that would otherwise push it down.
   */
  hold = (rowKey: string, removedKey: string): void => {
    const feed = this.#feed;

    if (feed.focusedKey === removedKey) feed.stuck = false;

    if (!feed.stuck && !feed.elements.has(rowKey)) feed.rowTarget = rowKey;

    if (!feed.stuck)
      feed.anchor = holdAnchor(rowKey, feed.elements, feed.scroller, feed.focusedKey === removedKey) ?? feed.anchor;
    feed.identifyAnchor();
  };

  /**
   * Keeps this row (a header the reader just opened or closed) where it is on screen: what is below it grows or
   * shrinks, what is above stays. A reader following the end stops following, so the end does not pull it up.
   * With `unfold`, newly exposed work rows expand below this header.
   */
  keep = (rowKey: string, { unfold = false }: { unfold?: boolean } = {}): void => {
    const feed = this.#feed;
    const element = feed.elements.get(rowKey);
    const { scroller } = feed;

    if (!scroller || !element) return;
    feed.endScroll.cancel();
    feed.stuck = false;
    feed.rowTarget = undefined;

    feed.anchor = {
      key: rowKey,
      element,
      top: element.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
    };

    feed.identifyAnchor();

    if (unfold) feed.entrances.unfoldAfter(rowKey);
  };
}
