import { useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useContentInsets } from "../../ui/ScreenFrame";
import { useColors } from "../../ui/theme";
import { ConnectionBanner } from "./ConnectionStatus";
import { SidebarTools } from "./SidebarTools";
import { SidebarBackdrop } from "./SidebarBrand";
import { sidebarListInset } from "./sidebar-scale";

/** The scroll view docks one brand row above the visible pane so the toolbar pins at its safe edge. */
export function useSidebarListHeader(
  threadQuery: string,
  renderControls: (beforeSwitch: (searchFocused: boolean) => void, focusSearch: boolean) => ReactNode,
) {
  const insets = useContentInsets();
  const c = useColors();
  const [brandHeight, setBrandHeight] = useState(48);
  const [controlsHeight, setControlsHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  const [start, setStart] = useState({ y: 0, focusSearch: false });
  const offset = useSharedValue(0);
  const scroll = useAnimatedScrollHandler((event) => offset.set(event.contentOffset.y));
  const listTop = useDerivedValue(() => headerHeight + Math.max(0, brandHeight - offset.get()));

  // The tabs dock at the safe edge. The brand keeps scrolling to the top of the screen.
  const brandTravel = brandHeight + insets.top;
  const brandOffset = useDerivedValue(() => Math.min(brandTravel, offset.get()));
  const collapsed = useDerivedValue(() => Math.max(0, Math.min(brandHeight, brandOffset.get())));

  // Rows start passing behind the controls as soon as the tabs dock.
  const headerStyle = useAnimatedStyle(() => ({
    backgroundColor: collapsed.get() >= brandHeight ? c.sidebar : "transparent",
  }));

  // Keep the toolbar in place without scrolling the new list's first row behind it.
  function beforeSwitch(searchFocused: boolean) {
    setStart({
      y: collapsed.get(),
      focusSearch: searchFocused,
    });
  }

  const header = (
    <Animated.View onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)} style={headerStyle}>
      <View onLayout={(event) => setControlsHeight(event.nativeEvent.layout.height)}>
        <View style={{ height: brandHeight, alignItems: "flex-end", justifyContent: "center", paddingRight: 8 }}>
          <SidebarTools query={threadQuery} />
        </View>
        {renderControls(beforeSwitch, start.focusSearch)}
      </View>
      <ConnectionBanner />
    </Animated.View>
  );

  return {
    backdrop: (
      <SidebarBackdrop
        controlsHeight={controlsHeight}
        brandHeight={brandHeight}
        collapsed={collapsed}
        brandOffset={brandOffset}
        onBrandHeight={setBrandHeight}
      />
    ),
    brandHeight,
    brandTravel,
    offset,
    listTop,
    listProps: {
      ListHeaderComponent: header,
      ListHeaderComponentStyle: { marginHorizontal: -sidebarListInset },
      stickyHeaderIndices: [0],
      contentOffset: { x: 0, y: start.y },
      onLayout: (event: LayoutChangeEvent) => setViewportHeight(event.nativeEvent.layout.height),
      onScroll: scroll,
      scrollEventThrottle: 16,
      scrollIndicatorInsets: { top: brandHeight },
      // Android otherwise scrolls back to the original layout position of the already visible search field.
      scrollsChildToFocus: false,
      keyboardShouldPersistTaps: "handled" as const,
      automaticallyAdjustContentInsets: false,
      contentInsetAdjustmentBehavior: "never" as const,
      // Keep the translated sticky cell attached after its original position leaves the Android viewport.
      removeClippedSubviews: false,
      contentContainerStyle: {
        paddingHorizontal: sidebarListInset,
        paddingTop: brandHeight,
        // Short lists can scroll the full brand away.
        paddingBottom: insets.bottom + 8 + brandHeight,
        minHeight: viewportHeight + brandTravel,
      },
    },
  };
}

export type SidebarListHeader = ReturnType<typeof useSidebarListHeader>;
