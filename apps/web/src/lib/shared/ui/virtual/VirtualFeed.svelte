<script lang="ts" generics="T">
  import { dev } from "$app/env";
  import type { VirtualFeedProps } from "./feed-props.ts";
  import { untrack } from "svelte";
  import { whenVisibleIdle } from "../../idle.ts";
  import FeedFooterActions from "./FeedFooterActions.svelte";
  import { UiMemory } from "../memory.ts";
  import { FeedNavigation } from "./feed-navigation.ts";
  import { FeedPosition } from "./feed-position.svelte.ts";
  import { observeFeed, publishViewport, rowAttachment } from "./feed-measure.ts";
  import { overscanStep } from "./feed-range.ts";
  import { feedRowKey, navigateFeedKey } from "./feed-keys.ts";
  import { SizeIndex } from "./size-index.ts";
  import VirtualRow from "./VirtualRow.svelte";
  import { trackEmbedHover } from "./embed-hover.ts";
  import { listenFeedWheel } from "./feed-wheel.ts";
  import { watchFooterEdge } from "./footer-edge.ts";
  import { provideFeedFooterHeight } from "./viewport.ts";

  /**
   * A chat's scroll area: one scroll container with the rows (`role="feed"`, virtualized) and an overlay
   * `footer` (the composer) at the bottom of the chat column, with a fade above it and "Jump to latest".
   *
   * - Only the rows near the viewport are mounted; the others are padding sized from measurements
   *   (ResizeObserver, kept by key) or the average of their group.
   * - While the reader is at the bottom it stays there (new rows, streaming growth,
   *   the keyboard opening); once they scroll up, the first visible row keeps its place on screen when
   *   rows above change height or are added (also prepended older history).
   * - The first snapshot mounts its last rows; a layout effect pins them before the browser paints.
   * - `placeholder` stands where the rows will be while there are none (a skeleton, bottom-aligned
   *   above the footer like the end of the feed); the first rows after it resolve in. Rows added at the
   *   end later rise in once, when they first mount (`VirtualRow` `enter`); rows mounted by scrolling,
   *   prepended history do not. Rows inserted between shown ones enter only
   *   as `inserted` says (e.g. a fold that opened: its rows unfold, staggered). "Jump to latest" rises
   *   in and out.
   * - Keyboard: the scroll area is focusable (Page Up/Down, Home/End scroll it); inside a row, Page
   *   Up/Down move to the previous/next row (WAI-ARIA feed), Ctrl+End to the composer, Ctrl+Home back
   *   to the scroll area. A focused row stays mounted.
   */
  let {
    rows,
    key,
    group,
    estimate,
    label,
    hidden = false,
    busy = false,
    top,
    placeholder,
    row,
    footer,
    cardSpace,
    sidebarWidth,
    footerAccessory,
    footerFit = { fold: "open", margin: 0 },
    inserted,
    replacesTail,
    atEnd = $bindable(true),
    onreaderscroll,
    onreaderscrollend,
    onlatest,
    onviewport,
    scrollMemory,
    sizes,
    loading = false,
    ready = true,
    onready,
  }: VirtualFeedProps<T> = $props();

  const uid = $props.id();
  const id = `feed-${uid}`;

  const memory = new UiMemory();
  const index = untrack(() => sizes) ?? new SizeIndex((name) => untrack(() => estimate(name)));

  // The reading position (feed-position.svelte.ts) and how the reader and callers move it (feed-navigation.ts).
  const feed = new FeedPosition<T>(index, {
    rows: () => rows,
    key: () => key,
    group: () => group,
    scrollMemory: () => scrollMemory,
    loading: () => loading,
    ready: () => ready,
    footerFit: () => footerFit,
    onreaderscroll: () => onreaderscroll,
    onreaderscrollend: () => onreaderscrollend,
    onlatest: () => onlatest,
  });

  const navigation = new FeedNavigation(feed);

  provideFeedFooterHeight(() => feed.footerHeight);

  const { opening, extent, entrances, measurements, footerReserve, scrollIntent, endScroll } = feed;

  let footerElement = $state<HTMLElement>();
  let footerShell = $state<HTMLElement>();

  $effect(() => opening.connect(() => ({ following: feed.stuck, anchor: feed.anchor })));

  $effect(() => {
    if (!loading && !opening.positioned) return opening.startDeadline(feed.settle);
  });

  $effect(() => {
    if (hidden || !opening.positioned || !feed.shown || !feed.hasVirtualRows || feed.overscanLimit >= feed.fullOverscan)
      return;

    return whenVisibleIdle((deadline) => {
      const step = overscanStep(feed.stuck && !endScroll.active, deadline);
      feed.overscanLimit = Math.min(feed.fullOverscan, feed.overscanLimit + step);
    }, 1000);
  });

  $effect(() => void (atEnd = feed.stuck || !extent.overflows));

  $effect(() => {
    void feed.layout;

    return publishViewport(
      index,
      feed.scrollTop - feed.listTop,
      Math.max(0, feed.viewport - feed.footerHeight),
      onviewport,
    );
  });

  // --- New rows ---------------------------------------------------------------------------------------
  let previousTail: T | undefined;

  $effect.pre(() => {
    const expanded = entrances.update(
      feed.sized.map((r) => r.key),
      (at) => {
        const row = rows[at];

        return row === undefined ? undefined : inserted?.(row);
      },
      (at) =>
        previousTail !== undefined &&
        !feed.positions.has(key(previousTail)) &&
        !!replacesTail?.(rows[at]!, previousTail),
    );

    previousTail = replacesTail ? untrack(() => rows.at(-1)) : undefined;

    if (expanded !== undefined && feed.anchor?.key === expanded) feed.anchor.manualOpen = true;
  });

  // --- Measuring ------------------------------------------------------------------------------------
  const measure = rowAttachment(feed.elements, measurements.observer);

  $effect(() =>
    observeFeed(measurements.observer, feed.scroller, feed.list, footerShell, (node) => {
      if (untrack(() => feed.viewport) === 0) feed.viewport = measurements.viewport = node.clientHeight;
    }),
  );

  // A footer that just finished folding or opening: its settled height is the new baseline.
  $effect(() =>
    footerReserve.settled(footerFit.fold === "moving" ? undefined : footerShell, feed.footerState, feed.setTop),
  );

  $effect(() => () => {
    measurements.dispose();
    entrances.dispose();
    endScroll.cancel();
    clearTimeout(feed.rowTimer);
  });

  // Structural changes need a settle; content growth is already measured by ResizeObserver.
  // Reading scrollHeight for every text delta forces layout even when the row's height stays fixed.
  $effect(() => {
    if (!opening.positioned) void feed.measured;
    void feed.padTop;
    void feed.padBottom;
    void feed.sized;
    void feed.footerSpace;
    void loading;
    void ready;
    void feed.viewport;

    // As work expands, the virtual window can drop rows above the header. Their height
    // is already in padTop, but VirtualRow's deferred exits still occupy it until the
    // next microtask. Measure once they're gone, before paint.
    if (feed.anchor?.manualOpen) queueMicrotask(feed.settle);
    else untrack(feed.settle);

    if (!loading && ready && opening.positioned) untrack(() => onready?.());
  });

  // --- Keeping the place ----------------------------------------------------------------------------
  // One observer for the footer: its visible edge (Jump to latest, fade) and its height (the end reserve).
  // Untracked: the attachment measures once synchronously and must not resubscribe to the feed's state.
  const footerResized = (height: number, first: boolean) =>
    untrack(() =>
      first
        ? footerReserve.start(height, feed.footerState())
        : footerReserve.measure(height, feed.footerState(), feed.setTop),
    );

  $effect(() => (feed.scroller ? trackEmbedHover(feed.scroller, scrollIntent) : undefined));

  export const jumpToLatest = (animate = false) => navigation.jumpToLatest(animate);
  export const savePosition = () => navigation.savePosition();

  export const restorePosition = (position: Parameters<FeedNavigation<T>["restorePosition"]>[0]) =>
    navigation.restorePosition(position);

  export const showsLatest = () => navigation.showsLatest();

  /** Read the positioned window above the visible footer, including the same margin on both sides. */
  export const nearbyRows = (margin: number) => navigation.nearbyRows(margin);

  /** Read-only estimated/measured row offset, relative to the start of the list. */
  export const rowOffset = (at: number) => navigation.rowOffset(at);

  /** Jump even to an unmounted row; measurements then keep its start exactly at the top. */
  export const scrollToRow = (at: number, options?: { align: "start"; smooth?: boolean }) =>
    navigation.scrollToRow(at, options);

  /** Scrolls to the row with this key and focuses it; the reader stops following the end. False without the row. */
  export const reveal = (rowKey: string, headerHeight?: number) => navigation.reveal(rowKey, headerHeight);

  /** After a turn, let a following reader start an oversized answer at its first line. */
  export const scrollRowToTop = (rowKey: string) => navigation.scrollRowToTop(rowKey);

  /** The rows the reader is on (feed-navigation.ts `reading`). */
  export const reading = () => navigation.reading();

  /** Makes this row the one that keeps its place while the reader is scrolled up. */
  export const hold = (rowKey: string, removedKey: string) => navigation.hold(rowKey, removedKey);

  /** Keeps this row where it is on screen while what is below it grows or shrinks. */
  export const keep = (rowKey: string, options?: { unfold?: boolean }) => navigation.keep(rowKey, options);

  const onkeydown = (event: KeyboardEvent) =>
    navigateFeedKey(event, footerElement, feed.scroller, feed.positions, navigation.focusRow);
</script>

<div class="feed-shell relative h-full [--feed-end-gap:--spacing(8)]">
  <!-- Paint the fade under the scrollbar. Keep its moving edge local to the footer decorations:
       inheriting the per-frame custom property through the scroller restyles every mounted row. -->
  <div
    aria-hidden="true"
    class="footer-backdrop right-0"
    style:width="{feed.gutter}px"
    style:--feed-edge="{feed.footerEdge}px"
  ></div>
  <!-- The viewport already has a fixed height and clips overflow. Size/layout/paint containment
       prevents growing descendants from invalidating the surrounding application layout. -->
  <!-- The labelled, focusable scroll region supports native scrolling keys. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={feed.scroller}
    {id}
    class="relative h-full scroll-pt-(--feed-start-gap) scroll-stable overflow-y-auto overscroll-contain [contain:strict] [overflow-anchor:none] focus-visible:outline-none"
    style:scroll-padding-bottom="{feed.footerHeight}px"
    style:visibility={loading || opening.positioned ? undefined : "hidden"}
    role="region"
    aria-label={label}
    tabindex="0"
    onscroll={feed.onscroll}
    onscrollend={feed.onscrollend}
    {@attach (node) => listenFeedWheel(node, scrollIntent, navigation.onwheel)}
    ontouchmove={navigation.readerGesture}
    onpointerdown={(event) => {
      if (event.target === feed.scroller) navigation.readerGesture();
    }}
    onpointermove={(event) => {
      if (event.buttons === 1 && event.target === feed.scroller) navigation.readerGesture();
    }}
    onkeydown={navigation.scrollKey}
  >
    <div
      class="chat-column flex min-h-full flex-col px-4 sm:px-6"
      style:--chat-card-space={cardSpace}
      style:--sidebar-width={sidebarWidth}
    >
      <!-- A steady containing block: row transitions start and cancel without relayout of the list. -->
      <div class="flex grow [transform:translateY(0)] flex-col pt-(--feed-start-gap) pb-(--feed-end-gap)">
        {@render top?.()}
        {#if rows.length === 0 && placeholder}<div class="mt-auto">{@render placeholder()}</div>{/if}
        <!-- Keys and focus bubble up from the focusable articles (WAI-ARIA feed). -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div
          bind:this={feed.list}
          role="feed"
          data-probe-positioned={(dev && !loading && ready && opening.positioned) || undefined}
          aria-label={label}
          aria-busy={busy}
          style:padding-top="{feed.padTop}px"
          style:padding-bottom="{feed.padBottom}px"
          {onkeydown}
          onfocusin={(event) => (feed.focusedKey = feedRowKey(event.target))}
          onfocusout={(event) => {
            if (!(event.relatedTarget instanceof Node) || !feed.list?.contains(event.relatedTarget))
              feed.focusedKey = undefined;
          }}
        >
          {#each feed.visible as item, offset (key(item))}
            <VirtualRow
              key={key(item)}
              position={feed.start + offset + 1}
              count={feed.sized.length}
              {memory}
              {measure}
              enter={opening.positioned ? entrances.take(key(item)) : undefined}
              exiting={() => !feed.positions.has(key(item)) && inserted?.(item) === "unfold"}
            >
              {@render row(item, feed.start + offset)}
            </VirtualRow>
          {/each}
        </div>
        <div
          {@attach (end) => (feed.scroller ? extent.watchEnd(feed.scroller, end, feed.footerEdge) : undefined)}
          aria-hidden="true"
          class="-mt-px h-px shrink-0"
        ></div>
      </div>
      <!-- The end reserve (full footer plus margin): the footer folds and grows inside it without moving rows. -->
      <div aria-hidden="true" style:height="{feed.footerSpace}px" class="shrink-0"></div>
    </div>
  </div>
  <!-- Top fade: rows scrolled under the header blend into the thread surface, so the active tab continues into the
       thread and the edge hints that there is more above. Hidden at the very top, where nothing is above. -->
  <div
    aria-hidden="true"
    style:right="{feed.gutter}px"
    class={[
      "pointer-events-none absolute top-0 left-0 z-10 h-6 bg-linear-to-b from-(--feed-fade) to-transparent transition-opacity duration-(--duration-fast) ease-smooth-out motion-reduce:transition-none",
      feed.scrollTop < 1 && "opacity-0",
    ]}
  ></div>
  <!-- The footer and its fade are siblings of the scroller. Resizing them cannot move a row,
     change the virtual window, or make the browser reveal a contenteditable's flow position. -->
  <div class="pointer-events-none absolute bottom-0 left-0 isolate z-10 [contain:layout]" style:right="{feed.gutter}px">
    <div class="relative">
      <!-- Fade: the composer's shadow in the thread surface colour. Solid only below the composer's visible edge,
           then a gradient that starts right at that edge, so Jump to latest sits on the transition.
           The shell takes the footer's natural height; the rows' end space is the separate, steadier reserve. -->
      <div bind:this={footerShell} class="absolute inset-x-0 bottom-0 isolate">
        <div class="[clip-path:inset(-2rem_-4px_0)]">
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="chat-column px-4 sm:px-6"
            style:--chat-card-space={cardSpace}
            style:--sidebar-width={sidebarWidth}
            {onkeydown}
          >
            <div
              bind:this={footerElement}
              {@attach (element) => watchFooterEdge(element, (edge) => (feed.footerEdge = edge), footerResized)}
              class="pointer-events-auto relative composer-bottom [anchor-name:--conversation-composer]"
              onfocusin={() => scrollIntent.reset()}
              onbeforeinput={() => scrollIntent.reset()}
            >
              {@render footer?.()}
            </div>
          </div>
        </div>
        <div class="contents" style:--feed-edge="{feed.footerEdge}px">
          <div
            class="footer-backdrop right-0 left-[calc(-1*var(--feed-footer-outset,0px))] -z-10"
            aria-hidden="true"
          ></div>
          <FeedFooterActions
            accessory={footerAccessory}
            {cardSpace}
            {sidebarWidth}
            showJump={!feed.stuck && extent.overflows && !extent.endVisible}
            onjump={() => jumpToLatest(true)}
          />
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  /* The fades blend rows into the background the feed sits on: the thread surface unless the host sets
     `--feed-backdrop` (a bot chat sits on the canvas). */
  .feed-shell {
    --feed-start-gap: calc(var(--feed-header-height, 0px) + 0.5rem);
    --feed-fade: var(--feed-backdrop, var(--color-surface));
  }

  .footer-backdrop {
    position: absolute;
    bottom: 0;
    height: calc(var(--feed-edge) + var(--feed-end-gap));
    background: linear-gradient(to top, var(--feed-fade) var(--feed-edge), transparent);
    pointer-events: none;
  }
</style>
