import { untrack } from "svelte";
import { EndScroll } from "./end-scroll.svelte.ts";
import { captureAnchor, followScroll, settleAnchor, type FeedAnchor } from "./feed-anchor.ts";
import { FeedEntrances } from "./feed-entrances.ts";
import { FeedExtent } from "./feed-extent.svelte.ts";
import { FeedMeasurements } from "./feed-measure.ts";
import { COLD_OVERSCAN, feedRange, rowAlignmentSpace } from "./feed-range.ts";
import { FeedRows } from "./feed-rows.ts";
import { FeedScrollOpening, type FeedScrollMemory } from "./feed-scroll-memory.svelte.ts";
import { FooterReserve, type FooterFold } from "./footer-reserve.ts";
import { followingAfterScroll, ScrollIntent, scrollOrigin, type ReaderScroll } from "./scroll.ts";
import type { SizeIndex } from "./size-index.ts";

/** The VirtualFeed props its position reads, each read live. */
export interface FeedPositionProps<T> {
  readonly rows: () => readonly T[];
  readonly key: () => (row: T) => string;
  readonly group: () => (row: T) => string;
  readonly scrollMemory: () => FeedScrollMemory | undefined;
  readonly loading: () => boolean;
  readonly ready: () => boolean;
  readonly footerFit: () => { fold: FooterFold; margin: number };
  readonly onreaderscroll: () => ((scroll: ReaderScroll) => void) | undefined;
  readonly onreaderscrollend: () => (() => void) | undefined;
  readonly onlatest: () => (() => void) | undefined;
}

/**
 * Where the reader is in a VirtualFeed: the scroll geometry, the virtual window around it and the row that keeps
 * its place while they are scrolled up (`anchor`). `settle` brings the scroller back in line after rows or the
 * footer changed. Create once per feed, during its initialisation.
 */
export class FeedPosition<T> {
  /** The feed's props, read live. */
  readonly props: FeedPositionProps<T>;
  readonly index: SizeIndex;

  scroller = $state<HTMLElement>();
  list = $state<HTMLElement>();
  /** Viewport height; 0 until measured (server, hydration): then the last rows render. */
  viewport = $state(0);
  scrollTop = $state(0);
  listTop = $state(0);
  /** The end space under the rows: the footer's full height plus `footerMargin`, not its current height. */
  footerHeight = $state(0);
  /** From the footer's bottom to its visible top edge (footer-edge.ts). */
  footerEdge = $state(0);
  /** Width reserved by the scroller for a classic scrollbar. */
  gutter = $state(0);
  measured = $state(0);
  /** Following the end (the reader is at the bottom); a saved reading position starts away from it. */
  stuck = $state(true);
  // The overscan (most of it above the end, where the reader starts) grows to its full size in idle-time
  // steps after the first rows were measured, instead of rendering in the frame that opens the thread.
  overscanLimit = $state(COLD_OVERSCAN);
  focusedKey = $state<string>();
  /** A start-aligned last row needs enough space below it to reach the viewport's top. */
  alignedKey = $state<string>();

  /** The first row at the top of the viewport and its distance from the top edge. Not reactive. */
  anchor: FeedAnchor | undefined;
  rowTarget: string | undefined;
  rowTimer: ReturnType<typeof setTimeout> | undefined;
  lastTop = 0;
  smoothUntil = 0;

  readonly opening: FeedScrollOpening;
  readonly extent = new FeedExtent();
  readonly entrances = new FeedEntrances();
  readonly elements = new Map<string, HTMLElement>();
  readonly measurements: FeedMeasurements;
  readonly footerReserve = new FooterReserve((height) => (this.footerHeight = height));
  readonly scrollIntent = new ScrollIntent();
  readonly endScroll = new EndScroll();
  readonly #structure = new FeedRows<T>();

  constructor(index: SizeIndex, props: FeedPositionProps<T>) {
    this.props = props;
    this.index = index;
    this.stuck = untrack(() => props.scrollMemory()?.initial?.mode !== "anchor");
    this.opening = new FeedScrollOpening(untrack(props.scrollMemory));

    this.measurements = new FeedMeasurements(
      index,
      () => ({ positions: this.positions, sized: this.sized, scroller: this.scroller, list: this.list }),
      // A returning tail whose mounted rows match the retained sizes already has the right padding.
      // Changed sizes and saved anchors still wait for the frame that publishes the measurements.
      (unchanged) => {
        if (this.opening.positioned || (unchanged && this.stuck && this.shown && !this.opening.target)) this.settle();
      },
      (size) => {
        this.measured++;
        this.viewport = size.viewport;
        this.gutter = size.gutter;
        this.listTop = size.listTop;
      },
    );
  }

  readonly fullOverscan = $derived.by(() => Math.max(this.viewport, 480));
  readonly hasVirtualRows = $derived.by(() => this.start > 0 || this.#end < this.sized.length);
  readonly shown = $derived.by(() => this.viewport > 0 && this.props.rows().length > 0);
  readonly sized = $derived.by(() => this.#structure.update(this.props.rows(), this.props.key(), this.props.group()));
  readonly positions = $derived.by(() => new Map(this.sized.map((r, i) => [r.key, i])));

  readonly layout = $derived.by(() => {
    void this.measured;
    this.index.setRows(this.sized);

    return { total: this.index.total, count: this.sized.length };
  });

  readonly #range = $derived.by((): [number, number] => {
    void this.layout;
    // A smooth jump still needs rows around the moving viewport, even while following the end.
    const pinned = this.stuck && !this.endScroll.active;
    const anchor = this.stuck ? undefined : this.anchor;

    return feedRange(this.index, this.positions, {
      viewport: this.viewport,
      scrollTop: pinned ? 0 : this.scrollTop,
      listTop: pinned ? 0 : this.listTop,
      anchor: anchor && {
        ...anchor,
        key: this.props.scrollMemory()?.key?.(anchor.identity ?? anchor.key) ?? anchor.key,
      },
      stuck: pinned,
      overscan: Math.min(this.fullOverscan, this.overscanLimit),
      focused: this.focusedKey,
      restoring: this.opening.positioned ? undefined : this.opening.target,
    });
  });

  // Same bounds across scroll events and measurements: keep the slice and keyed rows intact.
  readonly start = $derived.by(() => this.#range[0]);
  readonly #end = $derived.by(() => this.#range[1]);
  readonly padTop = $derived.by(() => (void this.layout, this.index.offset(this.start)));

  // Both ends from the live index: a measurement not yet committed to `layout` must not leave a gap below the rows.
  readonly padBottom = $derived.by(() => (void this.layout, this.index.total - this.index.offset(this.#end)));
  readonly visible = $derived.by(() => this.props.rows().slice(this.start, this.#end));

  readonly #alignmentSpace = $derived.by(
    () => (
      void this.layout,
      rowAlignmentSpace(this.index, this.alignedKey, this.positions, this.viewport, this.footerHeight)
    ),
  );

  readonly footerSpace = $derived.by(() => this.footerHeight + this.#alignmentSpace);

  /** The footer reserve's view of the feed. */
  footerState = () => ({
    ...this.props.footerFit(),
    following: this.stuck && !this.endScroll.active,
    scroller: this.scroller,
  });

  setTop = (value: number) => {
    const { scroller } = this;

    if (!scroller) return;
    scroller.scrollTop = value;
    this.scrollIntent.programmatic(scroller.scrollTop);
    this.lastTop = scroller.scrollTop;
    this.scrollTop = scroller.scrollTop;
  };

  settle = () => {
    const { scroller, list } = this;

    if (!scroller || !list) return;

    if (!this.opening.positioned) {
      if (this.props.loading()) return;

      const currentWindowMeasured =
        (this.measured > 0 || this.shown) &&
        this.visible.every((row) => this.measurements.hasMeasured(this.elements.get(this.props.key()(row))));

      const restored = this.opening.place(
        scroller,
        this.elements,
        this.positions,
        this.props.ready() && currentWindowMeasured,
        this.viewport,
        this.setTop,
      );

      if (restored === false) return;

      this.anchor = restored;
      this.stuck = !restored;
    }

    // The reader scrolled and its scroll event is still to come: take it in first, or the old anchor
    // would undo the scroll.
    if (Math.abs(scroller.scrollTop - this.lastTop) >= 1) this.onscroll();

    if (this.endScroll.active || performance.now() < this.smoothUntil) return;

    if (this.rowTarget) {
      const element = this.elements.get(this.rowTarget);
      const at = this.positions.get(this.rowTarget);

      if (at === undefined) this.rowTarget = undefined;
      else if (!element) {
        this.setTop(this.listTop + this.index.offset(at));
        this.scrollTop = scroller.scrollTop;

        return;
      } else {
        this.anchor = { key: this.rowTarget, element, top: 0 };
        this.identifyAnchor();
        this.rowTarget = undefined;
      }
    }

    // A shorter height estimate can clamp the scroller to the end while its reading row is still far above it.
    // Restore that row before deciding whether a shrinking fold actually brought the reader to the end.
    if (!this.stuck) {
      const { anchor } = this;

      if (anchor) anchor.key = this.props.scrollMemory()?.key?.(anchor.identity ?? anchor.key) ?? anchor.key;

      if (!settleAnchor(this.anchor, this.elements, scroller, this.setTop)) {
        if (this.anchor && this.positions.has(this.anchor.key)) return;
        this.capture();
      }
    }

    if (!this.extent.follows(scroller, this.stuck, this.anchor?.manualOpen)) return;
    this.stuck = true;

    this.footerReserve.follow(this.props.footerFit().margin);
    this.extent.pin(scroller, this.setTop);
  };

  /** With `moved`, a scroll taken in before its event: the anchor follows it while still mounted. */
  capture(moved?: number) {
    const { scroller, list } = this;

    if (!scroller || !list || (moved !== undefined && followScroll(this.anchor, this.elements, moved))) return;
    const box = scroller.getBoundingClientRect();
    this.anchor = captureAnchor(list.children, box.top, box.bottom);
    this.identifyAnchor();
  }

  identifyAnchor() {
    const { anchor } = this;

    if (anchor) anchor.identity = this.props.scrollMemory()?.identity?.(anchor.key) ?? anchor.key;
  }

  /** Saves the reading position soon (a scroll in progress saves once it pauses). */
  schedule() {
    this.opening.schedule(() => ({ following: this.stuck, anchor: this.anchor }));
  }

  /** Without `event`, a scroll taken in before its event: rows on screen may still show uncorrected layout. */
  onscroll = (event?: Event) => {
    const { scroller } = this;

    if (!scroller) return;
    const top = scroller.scrollTop;

    // Multiple observer/effect passes may consume the same pending native scroll event. An
    // unchanged position is neither fresh reader intent nor a reason to recapture the anchor.
    if (Math.abs(top - this.lastTop) < 0.5) return;

    const origin = scrollOrigin(
      this.scrollIntent,
      scroller,
      this.lastTop,
      this.endScroll.active ? Infinity : this.smoothUntil,
    );

    if (origin === "reader") {
      const distance = scroller.scrollHeight - top - scroller.clientHeight;

      this.stuck = followingAfterScroll(this.stuck, origin, distance, this.lastTop - top, Boolean(this.rowTarget));

      this.props.onreaderscroll()?.({ distance, up: this.lastTop - top });
    }

    // A smooth scroll moves ahead of its events. Taken in by `settle`, after rows above were re-estimated, the
    // rows on screen are not corrected yet: the anchor moves by the reader's distance and settle restores the rest.
    if (!this.stuck && origin === "reader" && performance.now() >= this.smoothUntil)
      this.capture(event ? undefined : top - this.lastTop);
    this.lastTop = this.scrollTop = top;
    this.schedule();

    if (origin === "unattributed") this.settle();
  };

  onscrollend = () => {
    // Frame-driven end navigation writes scrollTop itself, which also emits scrollend.
    if (this.endScroll.active) return;
    this.onscroll();
    this.props.onreaderscrollend()?.();
    const wasSmooth = this.smoothUntil > 0;
    this.smoothUntil = 0;

    // Only a completed smooth navigation needs a new anchor. Our integer scrollTop
    // corrections also fire scrollend: recapturing those would accumulate rounding error
    // on each streamed paragraph instead of holding the original fractional offset.
    if (wasSmooth && !this.stuck) this.capture();
    this.settle();
  };
}
