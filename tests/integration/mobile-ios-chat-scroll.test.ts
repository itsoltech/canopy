import { describe, expect, test } from "bun:test";
import { iosChatCommit, iosChatResizeDecision } from "../../apps/mobile/src/features/composer/ios-chat-scroll";

describe("iOS chat scroll inset and offset coordination", () => {
  test("ignores unchanged insets during momentum and rubber-band overscroll", () => {
    // React re-render (e.g. atBottom flipping near the bottom) with unchanged inset during a fling.
    expect(
      iosChatResizeDecision({
        current: 104,
        next: 104,
        y: 15.667,
        interactive: false,
        shouldFollow: false,
      }),
    ).toEqual({ changed: false, offset: null });

    // Overscrolled past -104 during bottom bounce: unchanged inset must not truncate bounce.
    expect(
      iosChatResizeDecision({
        current: 104,
        next: 104,
        y: -204.333,
        interactive: false,
        shouldFollow: false,
      }),
    ).toEqual({ changed: false, offset: null });
  });

  test("preserves live scroll position on inset growth and non-clamping shrink while reading history", () => {
    // Opening the keyboard while reading history must commit inset only, never replaying stale y.
    expect(
      iosChatResizeDecision({
        current: 104,
        next: 370,
        y: 500,
        interactive: false,
        shouldFollow: false,
      }),
    ).toEqual({ changed: true, offset: null });

    // Growing inset during bottom overscroll must not snap out of UIKit bounce.
    expect(
      iosChatResizeDecision({
        current: 104,
        next: 140,
        y: -180,
        interactive: false,
        shouldFollow: false,
      }),
    ).toEqual({ changed: true, offset: null });

    // Rotation shrinking safe area while reading far from bottom needs no offset rewrite.
    expect(
      iosChatResizeDecision({
        current: 108,
        next: 95,
        y: 500,
        interactive: false,
        shouldFollow: false,
      }),
    ).toEqual({ changed: true, offset: null });

    // Shrinking inset past the current offset clamps cleanly to the new minimum.
    expect(
      iosChatResizeDecision({
        current: 370,
        next: 104,
        y: -250,
        interactive: false,
        shouldFollow: false,
      }),
    ).toEqual({ changed: true, offset: -104 });
  });

  test("tracks latest on composer/keyboard changes and yields to UIKit during interactive dismissal", () => {
    // Bot chat initial composer height measurement (0 -> 70 on top of 34pt safe area).
    expect(
      iosChatResizeDecision({
        current: 34,
        next: 104,
        y: -34,
        interactive: false,
        shouldFollow: true,
      }),
    ).toEqual({ changed: true, offset: -104 });

    // Interactive keyboard dismissal leaves contentOffset to UIKit.
    expect(
      iosChatResizeDecision({
        current: 370,
        next: 240,
        y: -370,
        interactive: true,
        shouldFollow: true,
      }),
    ).toEqual({ changed: true, offset: null });

    // Same-frame A -> B -> A change: latest requested inset is B (140), so returning to A (104) is not skipped.
    expect(
      iosChatResizeDecision({
        current: 140,
        next: 104,
        y: -140,
        interactive: false,
        shouldFollow: true,
      }),
    ).toEqual({ changed: true, offset: -104 });
  });

  test("separates initial offset from subsequent inset-only commits and detects same-coordinate repeats", () => {
    // Mount with explicit preparation anchor: emits +420 once.
    const mounted = iosChatCommit({
      currentInset: 100,
      commandId: 0,
      emittedId: -1,
      commandOffset: null,
      explicitInitialOffset: 420,
      lastEmittedOffset: null,
      y: 420,
    });

    expect(mounted).toEqual({
      contentOffsetY: 420,
      nextEmittedId: 0,
      nextLastEmittedOffset: 420,
      needsScrollFallback: false,
    });

    // Subsequent inset growth while reading history (commandId unchanged): inset-only commit, no offset.
    const grewInHistory = iosChatCommit({
      currentInset: 370,
      commandId: 0,
      emittedId: mounted.nextEmittedId,
      commandOffset: null,
      explicitInitialOffset: 420,
      lastEmittedOffset: mounted.nextLastEmittedOffset,
      y: 500,
    });

    expect(grewInHistory).toEqual({
      contentOffsetY: null,
      nextEmittedId: 0,
      nextLastEmittedOffset: 420,
      needsScrollFallback: false,
    });

    // Following keyboard open to -370 emits -370 without fallback.
    const keyboardOpened = iosChatCommit({
      currentInset: 370,
      commandId: 1,
      emittedId: grewInHistory.nextEmittedId,
      commandOffset: -370,
      explicitInitialOffset: null,
      lastEmittedOffset: grewInHistory.nextLastEmittedOffset,
      y: -104,
    });

    expect(keyboardOpened).toEqual({
      contentOffsetY: -370,
      nextEmittedId: 1,
      nextLastEmittedOffset: -370,
      needsScrollFallback: false,
    });

    // Interactive dismiss returns inset to 104 without advancing commandId (lastEmittedOffset stays -370).
    const interactiveDismiss = iosChatCommit({
      currentInset: 104,
      commandId: 1,
      emittedId: keyboardOpened.nextEmittedId,
      commandOffset: -370,
      explicitInitialOffset: null,
      lastEmittedOffset: keyboardOpened.nextLastEmittedOffset,
      y: -104,
    });

    expect(interactiveDismiss).toEqual({
      contentOffsetY: null,
      nextEmittedId: 1,
      nextLastEmittedOffset: -370,
      needsScrollFallback: false,
    });

    // Single-frame keyboard reopen back to -370 while live y is -104 requests scrollTo fallback.
    const instantReopen = iosChatCommit({
      currentInset: 370,
      commandId: 2,
      emittedId: interactiveDismiss.nextEmittedId,
      commandOffset: -370,
      explicitInitialOffset: null,
      lastEmittedOffset: interactiveDismiss.nextLastEmittedOffset,
      y: -104,
    });

    expect(instantReopen).toEqual({
      contentOffsetY: -370,
      nextEmittedId: 2,
      nextLastEmittedOffset: -370,
      needsScrollFallback: true,
    });
  });
});
