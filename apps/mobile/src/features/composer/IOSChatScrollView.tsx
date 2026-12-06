import { forwardRef, useCallback, useImperativeHandle, useState, type ComponentRef } from "react";
import { ScrollView, type ScrollViewProps } from "react-native";
import Animated, {
  scrollTo,
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedRef,
  useScrollOffset,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { useKeyboardHandler, type NativeEvent } from "react-native-keyboard-controller";
import { useContentInsets } from "../../ui/ScreenFrame";
import { useKeyboardFrame } from "../../ui/KeyboardWindow";
import { iosChatCommit, iosChatResizeDecision } from "./ios-chat-scroll";

/** Inverted iOS chat: commit inset and offset together on each native frame, retaining distance from the end. */
export const IOSChatScrollView = forwardRef<
  ComponentRef<typeof ScrollView>,
  ScrollViewProps & { composerInset?: SharedValue<number>; shouldFollow: () => boolean }
>(function IOSChatScrollView({ composerInset, shouldFollow, ...props }, ref) {
  const safe = useContentInsets().bottom;
  const keyboard = useKeyboardFrame();
  const scroll = useAnimatedRef<ComponentRef<typeof ScrollView>>();

  const [initial] = useState(() => ({
    offset: props.contentOffset ?? { x: 0, y: -safe },
    explicitOffset: props.contentOffset ? props.contentOffset.y : null,
  }));

  const y = useSharedValue(initial.offset.y);
  useScrollOffset(scroll, y);
  const inset = useSharedValue<number | null>(null);
  const initialInset = useSharedValue<number | null>(null);
  const commandOffset = useSharedValue<number | null>(null);
  const commandId = useSharedValue(0);
  const emittedId = useSharedValue(-1);
  const lastEmittedOffset = useSharedValue<number | null>(null);
  const interactive = useSharedValue(false);

  useImperativeHandle(ref, () => {
    const view = scroll.current;

    if (!view) throw new Error("Chat scroll view must be mounted before its handle is read.");

    return view;
  }, [scroll]);

  // The keyboard and the composer can resize in the same frame. A native scroll event may still
  // carry the previous offset, so use the feed's follow intent for both changes.
  const resize = useCallback(
    (next: number) => {
      "worklet";

      const decision = iosChatResizeDecision({
        current: inset.get() ?? initialInset.get(),
        next,
        y: y.get(),
        interactive: interactive.get(),
        shouldFollow: shouldFollow(),
      });

      if (!decision.changed) return;
      inset.set(next);

      if (decision.offset !== null) {
        commandOffset.set(decision.offset);
        commandId.set(commandId.get() + 1);
      }
    },
    [inset, initialInset, y, interactive, shouldFollow, commandOffset, commandId],
  );

  useAnimatedReaction(
    () => safe + (composerInset?.get() ?? 0),
    () => resize(Math.max(safe, -keyboard.height.get()) + (composerInset?.get() ?? 0)),
    [safe, composerInset, keyboard, resize],
  );

  const move = useCallback(
    (event: NativeEvent) => {
      "worklet";
      resize(Math.max(safe, event.height) + (composerInset?.get() ?? 0));
    },
    [safe, composerInset, resize],
  );

  useKeyboardHandler(
    {
      onMove: move,
      onInteractive: (event) => {
        "worklet";
        interactive.set(true);
        move(event);

        // A cancelled drag can return to the docked frame without another end event.
        if (event.progress >= 1) interactive.set(false);
      },
      onEnd: (event) => {
        "worklet";
        move(event);
        interactive.set(false);
      },
    },
    [move, interactive],
  );

  const explicitInitialOffset = initial.explicitOffset;

  const animatedProps = useAnimatedProps(() => {
    const currentInset = inset.get() ?? safe + (composerInset?.get() ?? 0);

    if (initialInset.get() === null) initialInset.set(currentInset);
    const id = commandId.get();

    const commit = iosChatCommit({
      currentInset,
      commandId: id,
      emittedId: emittedId.get(),
      commandOffset: commandOffset.get(),
      explicitInitialOffset,
      lastEmittedOffset: lastEmittedOffset.get(),
      y: y.get(),
    });

    emittedId.set(commit.nextEmittedId);
    lastEmittedOffset.set(commit.nextLastEmittedOffset);

    let updates: ScrollViewProps = {
      contentInset: { top: currentInset, bottom: 0, left: 0, right: 0 },
      scrollIndicatorInsets: { top: currentInset, bottom: 0, left: 0, right: 0 },
    };

    // Inset-only commits must not replay an old scroll command after the user has scrolled.
    if (commit.contentOffsetY !== null) {
      const next = commit.contentOffsetY;
      updates = { ...updates, contentOffset: { x: 0, y: next } };

      // Fabric skips contentOffset when oldProps.contentOffset == newProps.contentOffset (for example,
      // reopening the keyboard in one frame after interactive dismissal left the shadow prop unchanged).
      if (commit.needsScrollFallback) {
        requestAnimationFrame(() => {
          "worklet";

          if (commandId.get() === id && !interactive.get()) scrollTo(scroll, 0, next, false);
        });
      }

      y.set(next);
    }

    return updates;
  });

  return <Animated.ScrollView {...props} ref={scroll} contentOffset={initial.offset} animatedProps={animatedProps} />;
});
