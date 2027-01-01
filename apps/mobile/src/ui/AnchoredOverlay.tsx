import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type ComponentRef,
  type ComponentProps,
} from "react";
import { AccessibilityInfo, View } from "react-native";
import Animated, { useAnimatedRef, useSharedValue, type AnimatedRef, type SharedValue } from "react-native-reanimated";
import type { EdgeInsets } from "react-native-safe-area-context";
import { AnchoredSurface } from "./AnchoredSurface";

export interface AnchoredContent {
  id: string;
  anchor: AnimatedRef<ComponentRef<typeof View>>;
  anchorLayout: SharedValue<number>;
  anchorMotion?: SharedValue<number> | undefined;
  label: string;
  /** A surface retained for its exit may decline a second Back press. */
  onClose: () => void | boolean;
  children: ReactNode;
  modal: boolean;
  hint: { heading: ReactNode; background: ReactNode } | undefined;
  maxHeight: number;
  disclosure: boolean;
  attached: boolean;
  renderSurface?: (props: ComponentProps<typeof AnchoredSurface>) => ReactNode;
}

const Portal = createContext<{
  show: (content: AnchoredContent, opening: boolean) => void;
  remove: (id: string) => void;
} | null>(null);

export function useHasAnchoredHost() {
  return useContext(Portal) !== null;
}

/** A portal in the current native window: it never dismisses or replaces the composer's keyboard. */
export function AnchoredOverlayHost({
  children,
  insets,
  dismissRef,
}: {
  children: ReactNode;
  insets: EdgeInsets;
  /** Native modal windows receive Android Back through Modal.onRequestClose. */
  dismissRef?: RefObject<(() => boolean) | null>;
}) {
  const host = useAnimatedRef<ComponentRef<typeof View>>();
  const hostLayout = useSharedValue(0);
  const [content, setContent] = useState<AnchoredContent>();
  const active = useRef<AnchoredContent>(undefined);
  useImperativeHandle(
    dismissRef,
    () => () => {
      if (!active.current) return false;

      return active.current.onClose() !== false;
    },
    [],
  );

  const portal = useMemo(
    () => ({
      show: (next: AnchoredContent, opening: boolean) => {
        // Live updates refresh their own panel; only a new opening may replace another overlay.
        if (active.current?.id !== next.id) {
          if (!opening) return;
          active.current?.onClose();
        }

        active.current = next;
        setContent(next);
      },
      remove: (id: string) => {
        if (active.current?.id !== id) return;
        active.current = undefined;
        setContent(undefined);
      },
    }),
    [],
  );

  return (
    <Portal.Provider value={portal}>
      <Animated.View
        ref={host}
        collapsable={false}
        onLayout={content ? () => hostLayout.set(hostLayout.get() + 1) : undefined}
        style={{ flex: 1 }}
      >
        {/* Accessibility isolation must not reparent the focused input when this view becomes native. */}
        <View
          collapsable={false}
          style={{ flex: 1 }}
          accessibilityElementsHidden={content?.modal}
          importantForAccessibility={content?.modal ? "no-hide-descendants" : "auto"}
          onTouchStartCapture={content?.hint ? content.onClose : undefined}
        >
          {children}
        </View>
        {content && (
          <Fragment key={content.id}>
            {content.renderSurface ? (
              content.renderSurface({ content, host, hostLayout, insets })
            ) : (
              <AnchoredSurface content={content} host={host} hostLayout={hostLayout} insets={insets} />
            )}
          </Fragment>
        )}
      </Animated.View>
    </Portal.Provider>
  );
}

/** The anchor always keeps its natural size. Only the host subscribes to the portalled content. */
export function AnchoredOverlay({
  visible,
  onClose,
  label,
  children,
  anchor,
  externalAnchor,
  anchorHitSlop,
  anchorMotion,
  modal = true,
  hint,
  maxHeight = 320,
  disclosure = false,
  attached = false,
  triggerRef,
  renderSurface,
}: {
  visible: boolean;
  onClose: AnchoredContent["onClose"];
  label: string;
  children: ReactNode;
  anchor?: ReactNode;
  /** A picker can live separately from its trigger, without adding a view to the trigger's layout. */
  externalAnchor?: RefObject<ComponentRef<typeof View> | null>;
  anchorHitSlop?: number;
  /** Optional UI-thread signal when the anchor moves without a local layout event. */
  anchorMotion?: SharedValue<number>;
  modal?: boolean;
  /** A hint dismisses on outside touches and lets the same touch reach the editor or another control. */
  hint?: AnchoredContent["hint"];
  maxHeight?: number;
  /** Composer trays reveal their height upward without changing the feed reserve. */
  disclosure?: boolean;
  /** A composer tab joins its bottom edge without a gap, shadow or separate panel header. */
  attached?: boolean;
  triggerRef?: RefObject<ComponentRef<typeof View> | null>;
  renderSurface?: AnchoredContent["renderSurface"];
}) {
  const portal = useContext(Portal);
  const ref = useAnimatedRef<ComponentRef<typeof View>>();
  const anchorLayout = useSharedValue(0);
  const id = useId();
  const wasVisible = useRef(false);
  const published = useRef(false);

  if (!portal) throw new Error("Anchored overlays require a ScreenFrame.");

  useLayoutEffect(() => {
    if (visible && externalAnchor?.current && externalAnchor.current !== ref.current) ref(externalAnchor.current);

    if (visible)
      portal.show(
        {
          id,
          anchor: ref,
          anchorLayout,
          anchorMotion,
          label,
          onClose,
          children,
          modal: modal && !hint,
          hint,
          maxHeight,
          disclosure,
          attached,
          renderSurface,
        },
        !published.current,
      );
    else portal.remove(id);
    published.current = visible;
  }, [
    portal,
    visible,
    id,
    ref,
    externalAnchor,
    anchorLayout,
    anchorMotion,
    label,
    onClose,
    children,
    modal,
    hint,
    maxHeight,
    disclosure,
    attached,
    renderSurface,
  ]);

  useLayoutEffect(
    () => () => {
      published.current = false;
      portal.remove(id);
    },
    [portal, id],
  );

  useEffect(() => {
    const restore = wasVisible.current && !visible && modal && !hint;
    wasVisible.current = visible;

    if (!restore || !triggerRef) return;
    let current = true;

    const frame = requestAnimationFrame(() => {
      void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
        if (enabled && current && triggerRef.current)
          AccessibilityInfo.sendAccessibilityEvent(triggerRef.current, "focus");
      });
    });

    return () => {
      current = false;
      cancelAnimationFrame(frame);
    };
  }, [visible, modal, hint, triggerRef]);

  if (externalAnchor) return null;

  return (
    <Animated.View
      ref={ref}
      hitSlop={anchorHitSlop}
      collapsable={false}
      onLayout={visible ? () => anchorLayout.set(anchorLayout.get() + 1) : undefined}
    >
      {anchor}
    </Animated.View>
  );
}
