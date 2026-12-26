import { createContext, useContext, type ReactNode } from "react";
import { View } from "react-native";
import Animated, { makeMutable, useAnimatedStyle, useSharedValue, type SharedValue } from "react-native-reanimated";
import { InputID } from "./ChatKeyboard";

/** The floating composer's motion on the UI thread (useFloatingComposer); every part of the composer reads it. */
export interface ComposerMotion {
  /** How open it is: 0 compact … 1 expanded. */
  readonly progress: SharedValue<number>;
  /** Focus transition shared by the draft, its suggestions and the new-thread header. */
  readonly writing: SharedValue<number>;
  /** The field has focus (React's copy, for touch and accessibility). */
  readonly focused: boolean;
  readonly onFocus: (focused: boolean) => void;
  /** A delivery or its picker is holding the writing state during keyboard dismissal. */
  readonly holding?: boolean;
  readonly onSendMenu?: (open: boolean) => void;
  /** A short visible viewport temporarily hides the toolbar while retaining its mounted controls. */
  readonly constrained?: boolean;
}

/** A composer outside a floating layout (new thread, side-thread creation): always open, controls always shown. */
const fixed: ComposerMotion = {
  progress: makeMutable(1),
  writing: makeMutable(0),
  focused: false,
  onFocus: () => {},
};

export const ComposerMotionContext = createContext<ComposerMotion>(fixed);

/** A sheet rendered in the tray owns a separate input, even when the thread dock is folded. */
export function FixedComposer({ children }: { children: ReactNode }) {
  return (
    <ComposerMotionContext.Provider value={fixed}>
      <InputID.Provider value={undefined}>{children}</InputID.Provider>
    </ComposerMotionContext.Provider>
  );
}

export function useComposerMotion() {
  return useContext(ComposerMotionContext);
}

/**
 * Native counterpart of ComposerFold: the controls stay mounted (pickers and their choices keep their state); their
 * own clipped height and opacity follow the composer's motion on the UI thread. Only this overlay lays out while it
 * moves, never the timeline beside it.
 */
export function ComposerFold({
  open,
  expandedHeight,
  children,
}: {
  open: boolean;
  /** Reserve the row before its first native measurement; controls must be whole during a screen push. */
  expandedHeight: number;
  children: ReactNode;
}) {
  const { progress, constrained } = useComposerMotion();
  const height = useSharedValue(expandedHeight);

  const style = useAnimatedStyle(() => {
    const shown = progress.get();

    // Open the clip before painting the controls so they never cross the moving send button.
    return { height: height.get() * Math.min(1, shown / 0.8), opacity: Math.max(0, (shown - 0.8) / 0.2) };
  });

  return (
    <Animated.View
      pointerEvents={open && !constrained ? "auto" : "none"}
      accessibilityElementsHidden={!open || constrained}
      importantForAccessibility={open && !constrained ? "auto" : "no-hide-descendants"}
      style={[{ overflow: "hidden" }, style]}
    >
      <View
        onLayout={(event) => height.set(event.nativeEvent.layout.height)}
        style={{ position: "absolute", top: 0, left: 0, right: 0 }}
      >
        {children}
      </View>
    </Animated.View>
  );
}
