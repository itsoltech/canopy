import { forwardRef, useImperativeHandle, useRef, type ComponentRef } from "react";
import { ScrollView, type ScrollViewProps } from "react-native";
import Animated, {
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

/** Inverted iOS chat: commit inset and offset together on each native frame, retaining distance from the end. */
export const IOSChatScrollView = forwardRef<
  ComponentRef<typeof ScrollView>,
  ScrollViewProps & { composerInset?: SharedValue<number>; shouldFollow: () => boolean }
>(function IOSChatScrollView({ composerInset, shouldFollow, ...props }, ref) {
  const safe = useContentInsets().bottom;
  const keyboard = useKeyboardFrame();
  const scroll = useAnimatedRef<ComponentRef<typeof ScrollView>>();
  const initial = useRef(props.contentOffset ?? { x: 0, y: -safe });
  const y = useSharedValue(initial.current.y);
  useScrollOffset(scroll, y);
  const inset = useSharedValue<number | null>(null);
  const target = useSharedValue<number | null>(props.contentOffset ? initial.current.y : null);
  const emitted = useSharedValue<number | null>(null);
  const interactive = useSharedValue(false);

  useImperativeHandle(ref, () => {
    const view = scroll.current;

    if (!view) throw new Error("Chat scroll view must be mounted before its handle is read.");

    return view;
  }, [scroll]);

  // The keyboard and the composer can resize in the same frame. A native scroll event may still
  // carry the previous offset, so use the feed's follow intent for both changes.
  const resize = (next: number) => {
    "worklet";
    inset.set(next);

    if (!interactive.get()) target.set(shouldFollow() ? -next : Math.max(-next, y.get()));
  };

  useAnimatedReaction(
    () => safe + (composerInset?.get() ?? 0),
    () => resize(Math.max(safe, -keyboard.height.get()) + (composerInset?.get() ?? 0)),
  );

  const move = (event: NativeEvent) => {
    "worklet";
    resize(Math.max(safe, event.height) + (composerInset?.get() ?? 0));
  };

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
    [safe, y, inset, target, interactive, shouldFollow, composerInset],
  );

  const animatedProps = useAnimatedProps(() => {
    const currentInset = inset.get() ?? safe + (composerInset?.get() ?? 0);
    const next = target.get() ?? -currentInset;
    const changed = emitted.get() !== next;
    emitted.set(next);

    let updates: ScrollViewProps = {
      contentInset: { top: currentInset, bottom: 0, left: 0, right: 0 },
      scrollIndicatorInsets: { top: currentInset, bottom: 0, left: 0, right: 0 },
    };

    // Inset-only commits must not replay an old scroll command after the user has scrolled.
    if (changed) updates = { ...updates, contentOffset: { x: 0, y: next } };

    if (changed) y.set(next);

    return updates;
  });

  return <Animated.ScrollView {...props} ref={scroll} contentOffset={initial.current} animatedProps={animatedProps} />;
});
