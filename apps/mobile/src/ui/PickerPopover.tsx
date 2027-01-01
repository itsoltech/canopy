import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { AccessibilityInfo, Keyboard, StyleSheet, Text, TextInput, View, type HostInstance } from "react-native";
import { AnchoredOverlay, AnchoredOverlayHost, useHasAnchoredHost } from "./AnchoredOverlay";
import { AnchoredMorphSurface } from "./AnchoredMorphSurface";
import { IconButton } from "./Button";
import { CompactControls, MinimumTouchTarget, useMinimumTouchTarget } from "./density";
import { useAnchoredMorph } from "./useAnchoredMorph";
import { styles, useColors } from "./theme";

export type PickerAnchor = RefObject<ComponentRef<typeof View> | null>;

export const PickerAnchorContext = createContext<PickerAnchor | undefined>(undefined);

export function usePickerAnchor(): PickerAnchor {
  return useRef<ComponentRef<typeof View>>(null);
}

export function usePickerTrigger(anchor?: PickerAnchor) {
  const inherited = useContext(PickerAnchorContext);

  return useHasAnchoredHost() ? (anchor ?? inherited) : undefined;
}

interface Props {
  anchor: PickerAnchor;
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  title: string;
  titleField?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  /** A virtualized list owns scrolling below the title and fills the available panel. */
  list?: boolean;
  footer?: ReactNode;
  width?: number;
  triggerRadius?: number;
}

/** Keep only the last visible contents during the reverse morph. Closed pickers own no motion or listeners. */
export function PickerPopover(props: Props) {
  const [present, setPresent] = useState(props.visible);

  if (props.visible && !present) setPresent(true);

  if (!present) return null;

  return <OpenPicker {...props} remove={() => setPresent(false)} />;
}

/** Only a search field in this panel borrows focus. Respect an explicit IME dismissal. */
function usePickerFocus(visible: boolean) {
  const panel = useRef<ComponentRef<typeof View>>(null);
  const previous = useRef<HostInstance | null>(null);
  const hadKeyboard = useRef(false);

  useLayoutEffect(() => {
    const input = TextInput.State.currentlyFocusedInput();

    if (visible) {
      previous.current = input ?? null;
      hadKeyboard.current = Keyboard.isVisible();

      return;
    }

    if (hadKeyboard.current && !Keyboard.isVisible()) return;

    if (input && panel.current?.contains(input) && previous.current?.isConnected) previous.current.focus();
  }, [visible]);

  return panel;
}

function OpenPicker({ visible, onClose, onDismiss, remove, ...props }: Props & { remove: () => void }) {
  const c = useColors();
  const touchTarget = useMinimumTouchTarget();
  const [last, setLast] = useState(props);
  const [positioned, setPositioned] = useState(false);
  const didPosition = useCallback(() => setPositioned(true), []);
  const closeButton = usePickerAnchor();
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const panel = usePickerFocus(visible);
  const dismissChild = useRef<(() => boolean) | null>(null);
  const current = useRef({ visible, onClose, onDismiss, remove, anchor: props.anchor });
  useLayoutEffect(() => {
    current.current = { visible, onClose, onDismiss, remove, anchor: props.anchor };
  });

  const close = useCallback(() => {
    if (!current.current.visible) return false;

    if (!dismissChild.current?.()) current.current.onClose();

    return true;
  }, []);

  const finish = useCallback(
    (opened: boolean) => {
      const state = current.current;

      if (opened !== state.visible) return;

      if (opened) {
        void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
          const target = heading.current ?? closeButton.current;

          if (enabled && current.current.visible && target) AccessibilityInfo.sendAccessibilityEvent(target, "focus");
        });
      } else {
        state.remove();
        requestAnimationFrame(() => {
          void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
            if (enabled && state.anchor.current?.isConnected)
              AccessibilityInfo.sendAccessibilityEvent(state.anchor.current, "focus");
          });
        });
        state.onDismiss?.();
      }
    },
    [closeButton],
  );

  const progress = useAnchoredMorph(visible, true, positioned, finish);

  const {
    anchor,
    title,
    titleField,
    action,
    children,
    list,
    footer,
    width = 360,
    triggerRadius = 10,
  } = visible ? props : last;

  if (visible && (last.children !== children || last.footer !== footer || last.titleField !== titleField))
    setLast(props);

  return (
    <AnchoredOverlay
      visible
      label={title}
      externalAnchor={anchor}
      maxHeight={560}
      onClose={close}
      renderSurface={(surface) => (
        <View ref={panel} style={StyleSheet.absoluteFill} pointerEvents={visible ? "auto" : "box-only"}>
          <AnchoredOverlayHost insets={surface.insets} dismissRef={dismissChild}>
            <MinimumTouchTarget value={touchTarget}>
              <AnchoredMorphSurface
                {...surface}
                open={visible}
                progress={progress}
                didPosition={didPosition}
                width={width}
                triggerRadius={triggerRadius}
                radius={18}
                list={list}
                dimBackdrop
                footer={footer && <View style={{ paddingBottom: 8 }}>{footer}</View>}
              />
            </MinimumTouchTarget>
          </AnchoredOverlayHost>
        </View>
      )}
    >
      <View style={[styles.row, { paddingLeft: titleField ? 0 : 16, paddingRight: 8, minHeight: 44 }]}>
        {titleField ? (
          <View style={{ flex: 1 }}>{titleField}</View>
        ) : (
          <Text
            ref={heading}
            numberOfLines={2}
            accessibilityRole="header"
            style={[styles.overlayHeading, { flex: 1, color: c.muted }]}
          >
            {title}
          </Text>
        )}
        {action}
        <IconButton ref={closeButton} icon="x-mark" size="sm" label={`Close ${title}`} onPress={close} />
      </View>
      <CompactControls value={true}>
        <View style={{ paddingHorizontal: 8, paddingBottom: 8, flex: list ? 1 : undefined }}>{children}</View>
      </CompactControls>
    </AnchoredOverlay>
  );
}
