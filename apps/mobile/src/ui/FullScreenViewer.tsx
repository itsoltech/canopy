import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { Modal, StyleSheet, Text, type ModalProps } from "react-native";
import { AnchoredOverlayHost } from "./AnchoredOverlay";
import { KeyboardWindow } from "./KeyboardWindow";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { IconButton } from "./Button";
import { CompactControls } from "./density";
import { useMotion } from "./motion";
import { OverlayOrientations, registerFullScreenViewer } from "./overlay-stack";
import { styles, useColors } from "./theme";

function ViewerHost({ dismissRef, children }: { dismissRef: RefObject<(() => boolean) | null>; children: ReactNode }) {
  const insets = useSafeAreaInsets();

  return (
    <AnchoredOverlayHost insets={insets} dismissRef={dismissRef}>
      <SafeAreaView style={{ flex: 1 }}>{children}</SafeAreaView>
    </AnchoredOverlayHost>
  );
}

/**
 * Mounted only while open. Full opacity covers the underlying timeline, including every safe-area edge. With
 * `fade` (1 = opaque) the backdrop and header follow it, so a dismiss gesture reveals the timeline underneath.
 */
export function FullScreenViewer({
  title,
  viewerId,
  titleLines = 1,
  onClose,
  closeLabel = "Close viewer",
  onRequestClose = onClose,
  supportedOrientations,
  actions,
  fade,
  children,
}: {
  title: string;
  viewerId?: symbol;
  titleLines?: 1 | 2;
  onClose: () => void;
  closeLabel?: string;
  onRequestClose?: () => void;
  supportedOrientations?: ModalProps["supportedOrientations"];
  actions?: ReactNode;
  fade?: SharedValue<number>;
  children: ReactNode;
}) {
  const c = useColors();
  const dismissPanel = useRef<(() => boolean) | null>(null);
  const { reveal } = useMotion();
  const opacity = useAnimatedStyle(() => ({ opacity: fade ? fade.get() : 1 }));
  useLayoutEffect(() => registerFullScreenViewer(viewerId), [viewerId]);

  return (
    <Modal
      visible
      transparent={!!fade}
      animationType="none"
      presentationStyle={fade ? "overFullScreen" : "fullScreen"}
      onRequestClose={() => {
        if (!dismissPanel.current?.()) onRequestClose();
      }}
      supportedOrientations={supportedOrientations}
    >
      <SafeAreaProvider>
        <KeyboardWindow preload={false} gestureRoot>
          <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.background }, opacity]} />
          <ViewerHost dismissRef={dismissPanel}>
            <Animated.View entering={reveal.entering} accessibilityViewIsModal style={{ flex: 1 }}>
              <Animated.View
                style={[
                  styles.row,
                  { paddingHorizontal: 8, minHeight: 48, borderBottomWidth: 1, borderColor: c.rule },
                  opacity,
                ]}
              >
                <IconButton icon="x-mark" label={closeLabel} onPress={onClose} />
                <Text numberOfLines={titleLines} style={[styles.chrome, { flex: 1, minWidth: 0, color: c.text }]}>
                  {title}
                </Text>
                <CompactControls.Provider value={true}>{actions}</CompactControls.Provider>
              </Animated.View>
              <OverlayOrientations.Provider value={supportedOrientations}>{children}</OverlayOrientations.Provider>
            </Animated.View>
          </ViewerHost>
        </KeyboardWindow>
      </SafeAreaProvider>
    </Modal>
  );
}
