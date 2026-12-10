import { createContext, useContext, type ReactNode } from "react";
import { View, type ViewProps } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { IconButton } from "./Button";
import { useColors } from "./theme";
import type { SheetDragController } from "./useSheetGesture";

export const SheetDragContext = createContext<{ drag: SheetDragController | null; close: () => void }>({
  drag: null,
  close: () => {},
});

/** Only chrome opts into dragging on the UI thread; text inputs and native scroll views keep their own responders. */
export function SheetDragArea({ children, ...props }: ViewProps & { children: ReactNode }) {
  const { drag } = useContext(SheetDragContext);

  const gesture = usePanGesture({
    enabled: Boolean(drag?.enabled),
    activeOffsetY: [-6, 6],
    failOffsetX: [-6, 6],
    maxPointers: 1,
    onActivate: () => {
      "worklet";
      drag?.start();
    },
    onUpdate: ({ translationY }) => {
      "worklet";
      drag?.move(translationY);
    },
    onDeactivate: ({ translationY, velocityY, canceled }) => {
      "worklet";
      drag?.finish(translationY, velocityY, canceled);
    },
  });

  if (!drag) return <View {...props}>{children}</View>;

  return (
    <GestureDetector gesture={gesture}>
      <View {...props}>{children}</View>
    </GestureDetector>
  );
}

/** Wait for the shared exit before notifying a parent that may unmount the entire sheet. */
export function SheetCloseButton({ label }: { label: string }) {
  const { close } = useContext(SheetDragContext);

  return <IconButton icon="x-mark" size="sm" label={label} onPress={close} />;
}

export function SheetHandle() {
  const { close } = useContext(SheetDragContext);
  const c = useColors();

  return (
    <SheetDragArea
      accessible
      accessibilityRole="button"
      accessibilityLabel="Close"
      accessibilityHint="Drag down to close."
      accessibilityActions={[
        { name: "activate", label: "Close" },
        { name: "dismiss", label: "Close" },
      ]}
      onAccessibilityAction={close}
      onAccessibilityTap={close}
      onAccessibilityEscape={close}
      style={{ alignItems: "center", justifyContent: "center", height: 44, alignSelf: "stretch" }}
    >
      <View pointerEvents="none" style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.line }} />
    </SheetDragArea>
  );
}
