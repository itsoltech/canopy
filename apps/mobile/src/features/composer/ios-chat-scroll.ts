export interface IOSChatResizeInput {
  /** Latest requested inset, or the initial inset emitted on mount; null only before initialization. */
  readonly current: number | null;
  /** Target inset (`Math.max(safe, keyboardHeight) + composerInset`). */
  readonly next: number;
  /** Latest observed native scroll offset. */
  readonly y: number;
  /** UIKit owns `contentOffset` throughout an interactive keyboard dismissal drag and its release. */
  readonly interactive: boolean;
  /** Whether the feed should stay anchored to the latest message when the inset changes. */
  readonly shouldFollow: boolean;
}

export interface IOSChatResizeDecision {
  readonly changed: boolean;
  /** Explicit `contentOffset.y` command to commit with `next`, or `null` for an inset-only commit. */
  readonly offset: number | null;
}

/**
 * Decide whether an inset update should also commit a native `contentOffset.y` on iOS.
 *
 * Unchanged insets never touch `contentOffset` (preventing React re-renders such as `atBottom`
 * flips from replaying stale scroll offsets or truncating UIKit's bottom bounce). When reading
 * history, only a shrinking inset that would leave the viewport past the new minimum clamps.
 */
export function iosChatResizeDecision({
  current,
  next,
  y,
  interactive,
  shouldFollow,
}: IOSChatResizeInput): IOSChatResizeDecision {
  "worklet";

  if (current === next) return { changed: false, offset: null };

  if (interactive) return { changed: true, offset: null };

  if (shouldFollow) return { changed: true, offset: -next };

  if (current !== null && next < current && y < -next) return { changed: true, offset: -next };

  return { changed: true, offset: null };
}

export interface IOSChatCommitInput {
  readonly currentInset: number;
  readonly commandId: number;
  readonly emittedId: number;
  readonly commandOffset: number | null;
  readonly explicitInitialOffset: number | null;
  readonly lastEmittedOffset: number | null;
  readonly y: number;
}

export interface IOSChatCommitResult {
  readonly contentOffsetY: number | null;
  readonly nextEmittedId: number;
  readonly nextLastEmittedOffset: number | null;
  /** True when Fabric's `oldProps.contentOffset == newProps.contentOffset` diff would skip an explicit move. */
  readonly needsScrollFallback: boolean;
}

/**
 * Compute the next Fabric offset commit for `IOSChatScrollView`, separating the one-time initial
 * offset (`commandId === 0`) from subsequent explicit follow/clamp commands (`commandId > 0`).
 */
export function iosChatCommit(input: IOSChatCommitInput): IOSChatCommitResult {
  "worklet";

  if (input.emittedId === input.commandId) {
    return {
      contentOffsetY: null,
      nextEmittedId: input.emittedId,
      nextLastEmittedOffset: input.lastEmittedOffset,
      needsScrollFallback: false,
    };
  }

  const nextOffset = input.commandId === 0 ? (input.explicitInitialOffset ?? -input.currentInset) : input.commandOffset;

  if (nextOffset === null) {
    return {
      contentOffsetY: null,
      nextEmittedId: input.commandId,
      nextLastEmittedOffset: input.lastEmittedOffset,
      needsScrollFallback: false,
    };
  }

  return {
    contentOffsetY: nextOffset,
    nextEmittedId: input.commandId,
    nextLastEmittedOffset: nextOffset,
    needsScrollFallback: input.lastEmittedOffset === nextOffset && Math.abs(input.y - nextOffset) > 0.5,
  };
}
