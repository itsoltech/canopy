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
