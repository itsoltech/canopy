import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useComposerWriting } from "./useComposerWriting";
import { useComposerScroll } from "./useComposerScroll";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import type { useFollowingList } from "../../ui/useFollowingList";

interface Fold {
  readonly progress: SharedValue<number>;
  /** Folding or opening right now: the composer is between its sizes. */
  readonly moving: SharedValue<boolean>;
  /** Reduced motion: switch at once. */
  readonly instant: SharedValue<boolean>;
}

function animate({ progress, moving, instant }: Fold, compact: boolean, onSettled?: () => void) {
  "worklet";
  moving.set(true);
  const duration = instant.get() ? 0 : compact ? motion.medium : motion.slow;
  progress.set(
    withTiming(compact ? 0 : 1, { duration, easing: smoothOut }, (finished) => {
      if (!finished) return;
      moving.set(false);

      if (onSettled) scheduleOnRN(onSettled);
    }),
  );
}

/** Opening history has no transition: expose the latest control in the same initial layout. */
function restoreReading({ progress, moving }: Fold, folded: SharedValue<boolean>, publish: (compact: boolean) => void) {
  folded.set(true);
  progress.set(0);
  moving.set(false);
  publish(true);
}

/**
 * The floating composer's fold (web: ComposerCompaction), decided and animated on the UI thread: the list's scroll
 * handler folds it after a reader gesture travels toward older messages and opens it at the end, in the same frame.
 * Stream updates, keyboard changes and anchor corrections are not reader gestures and change nothing.
 *
 * Thread feeds measure the entire overlay on the UI thread and reserve its height below the latest row. Other chats
 * retain the measured expanded input height through folding; their accessories join the reserve at the end.
 * This input measurement serves keyboard gestures. Popovers, keyboard and safe areas are separate.
 */
export function useFloatingComposer<Item>(
  following: ReturnType<typeof useFollowingList<Item>>,
  protectedDraft = false,
  initialHeight = 0,
  /** When supplied, focus and draft contents replace scroll gestures as the source of the fold. */
  openForDraft?: boolean,
  sending = false,
) {
  const reduced = useReducedMotion();
  const [scrollCompact, setScrollCompact] = useState(false);
  const [focused, setFocused] = useState(false);
  const [sendMenu, setSendMenu] = useState(false);
  const holding = sending || sendMenu;
  const focusDriven = openForDraft !== undefined;
  const compact = focusDriven ? !focused && !openForDraft && !sendMenu : scrollCompact;
  const writingIntent = focused || holding || (focusDriven && compact);
  const [height, setHeight] = useState(initialHeight);
  // 1 open … 0 compact; every part of the composer follows it (ComposerMotionContext).
  const progress = useSharedValue(compact ? 0 : 1);
  const moving = useSharedValue(false);
  const instant = useSharedValue(reduced);
  const folded = useSharedValue(compact);
  const opening = useSharedValue(false);
  const guarded = useSharedValue(protectedDraft);
  const writing = useSharedValue(writingIntent ? 1 : 0);
  const room = useSharedValue(0);
  // The controls folding away for writing, or coming back.
  const shifting = useSharedValue(false);
  const measured = useRef(initialHeight);
  const accessoryMeasured = useRef(0);
  const [accessory, setAccessory] = useState(0);
  const motionState = useMemo(() => ({ progress, moving, instant }), [progress, moving, instant]);

  const settle = useCallback(() => {
    if ((!focusDriven && folded.get()) || opening.get() || moving.get() || shifting.get()) return;
    setHeight(measured.current);
  }, [focusDriven, folded, opening, moving, shifting]);

  const fold = useCallback(
    (next: boolean) => {
      "worklet";

      if (folded.get() === next) return false;
      folded.set(next);

      if (!focusDriven) {
        opening.set(!next);
        scheduleOnRN(setScrollCompact, next);
      }

      animate(motionState, next, focusDriven ? settle : undefined);

      return true;
    },
    [folded, opening, motionState, focusDriven, settle],
  );

  const { onScroll, reset } = useComposerScroll(following, moving, guarded, fold);

  /** Open from a tap or a protected draft in a scroll-driven composer. */
  const expand = useCallback(() => {
    if (focusDriven) return;
    reset();

    // An interaction with an already open input can change its natural size, including making it shorter.
    if (!folded.get() && !moving.get()) opening.set(false);
    fold(false);
    setScrollCompact(false);
  }, [focusDriven, reset, fold, folded, moving, opening]);

  // A question or draft arriving while folded opens it until another reader gesture.
  if (!focusDriven && protectedDraft && scrollCompact) setScrollCompact(false);

  useEffect(() => {
    instant.set(reduced);

    if (focusDriven) fold(compact);
  }, [instant, reduced, focusDriven, compact, fold]);

  const onFocus = useCallback(
    (next: boolean) => {
      reset();
      setFocused(next);
    },
    [reset],
  );

  // Keep the environment folded while the send or its menu dismisses the keyboard. An empty
  // compact dock retains that state until it opens again, so the environment cannot briefly reappear.
  useComposerWriting(writingIntent, writing, shifting, settle);

  const composerMotion = useMemo(
    () => ({ progress, writing, room, focused, onFocus, holding, compact, onSendMenu: setSendMenu }),
    [progress, writing, room, focused, onFocus, holding, compact],
  );

  useEffect(() => {
    guarded.set(protectedDraft);

    if (protectedDraft) expand();
  }, [protectedDraft, guarded, expand]);

  // Back at the end, the reserve takes what floated over history while reading.
  const { atBottom, isFollowing } = following;
  useEffect(() => {
    if (atBottom) setAccessory(accessoryMeasured.current);
  }, [atBottom]);

  function measureAccessory(next: number) {
    accessoryMeasured.current = next;

    if (isFollowing()) setAccessory(next);
  }

  function measure(event: LayoutChangeEvent) {
    measured.current = event.nativeEvent.layout.height;

    // Scroll compaction keeps its expanded reserve; focus-driven sizing uses either settled height.
    if ((!focusDriven && folded.get()) || moving.get() || shifting.get()) return;

    // onLayout crosses to JS: a partial frame can arrive after the UI animation's completion callback.
    // Keep the existing reserve until an expanded measurement catches up, even with reduced motion.
    if (opening.get()) {
      if (measured.current < height) return;
      opening.set(false);
    }

    if (Math.abs(measured.current - height) >= 1) {
      reset();
      settle();
    }
  }

  const listProps = focusDriven ? following.listProps : { ...following.listProps, onScroll };

  return {
    compact,
    motion: composerMotion,
    expand,
    showLatest: () => {
      expand();
      following.showLatest();
    },
    height,
    reserve: height + accessory,
    measure,
    measureAccessory,
    // FlatList already accounts for ListHeaderComponent; index 0 is the newest turn, not the reserve.
    listProps: { ...listProps, shouldFollow: following.shouldFollow },
    restoreReading: () => {
      if (!focusDriven) restoreReading(motionState, folded, setScrollCompact);
    },
  };
}
