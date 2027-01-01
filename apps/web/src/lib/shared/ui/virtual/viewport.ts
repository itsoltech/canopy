import { getContext, setContext } from "svelte";

// Only inline previews need the reserve. Inheriting it through the feed restyles every row on resize.
const FOOTER_HEIGHT = Symbol("feed-footer-height");
export const provideFeedFooterHeight = (height: () => number) => setContext(FOOTER_HEIGHT, height);
export const useFeedFooterHeight = () => getContext<(() => number) | undefined>(FOOTER_HEIGHT);

// Only chat videos need the visible height. Keep the CSS variable on the player itself.
const FEED_HEIGHT = Symbol("feed-height");
export const provideFeedViewportHeight = (height: () => number) => setContext(FEED_HEIGHT, height);
export const useFeedViewportHeight = () => getContext<(() => number) | undefined>(FEED_HEIGHT);

/** Actual on-screen rows, excluding overscan and the sticky footer. End is exclusive. */
export interface FeedViewport {
  readonly start: number;
  readonly end: number;
  readonly height: number;
}

/** Expanded row range, end exclusive. A tall first row can be in range while its top is far away. */
export interface NearbyRows {
  readonly start: number;
  readonly end: number;
  readonly includesListStart: boolean;
}
