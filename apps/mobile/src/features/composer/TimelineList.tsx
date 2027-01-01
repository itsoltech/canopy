import { useCallback, type ComponentType, type ReactElement, type Ref } from "react";
import { Platform, FlatList, View, type FlatListProps, type ScrollViewProps } from "react-native";
import {
  KeyboardChatScrollView,
  useKeyboardContext,
  type KeyboardChatScrollViewRef,
} from "react-native-keyboard-controller";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  type ScrollHandlerProcessed,
  type SharedValue,
  type AnimatedProps,
} from "react-native-reanimated";
import { useViewportScroll } from "../../ui/useViewportScroll";
import { ImageViewportContext } from "../attachments/image-viewport";
import { useContentInsets, useContentStyleInsets } from "../../ui/ScreenFrame";
import { styles } from "../../ui/theme";
import { useManualFeedAnchor } from "../../ui/feed-anchor";
import { IOSChatScrollView } from "./IOSChatScrollView";
import { keyboardLift, useKeyboardFrame } from "../../ui/KeyboardWindow";

const android = Platform.OS === "android";

// Reanimated's convenience FlatList replaces CellRendererComponent. Hoist the base wrapper to module scope so
// threads can measure actual cells without creating a new component class on every timeline mount.
const BaseAnimatedFlatList = Animated.createAnimatedComponent(FlatList);

type AnimatedList<Item> = ComponentType<AnimatedProps<FlatListProps<Item>> & { ref?: Ref<FlatList<Item>> }>;

/** Keep the newest row beside the composer throughout IME motion. Both use the current keyboard frame. */
function ThreadReserve({ bottom, composerInset }: { bottom: number; composerInset: SharedValue<number> }) {
  const keyboard = useKeyboardFrame();
  const style = useAnimatedStyle(() => ({ height: bottom + keyboardLift(keyboard, bottom) + composerInset.get() }));

  return <Animated.View pointerEvents="none" style={style} />;
}

/** Bot chats lift even while reading older messages. The native scroller already supplies its own IME inset. */
function AndroidBotScroll(props: ScrollViewProps & { ref?: Ref<KeyboardChatScrollViewRef> }) {
  const { bottom } = useContentInsets();
  const keyboard = useKeyboardFrame();
  const native = useKeyboardContext().reanimated;
  const correction = useDerivedValue(() => keyboardLift(keyboard, bottom) - keyboardLift(native, bottom));

  return <KeyboardChatScrollView {...props} inverted offset={bottom} extraContentPadding={correction} />;
}

/**
 * Inverted: the oldest end gets the floating header inset; the latest end has its composer reserve. A Reanimated
 * list, so scroll handlers (following, the composer's fold) run on the UI thread.
 */
export function TimelineList<Item>({
  contentContainerStyle,
  onScroll,
  onLayout,
  onContentSizeChange,
  composerInset,
  reserveInList = false,
  followingEnd,
  shouldFollow,
  disclosureAddsRows = false,
  ListHeaderComponent,
  ...props
}: Omit<AnimatedProps<FlatListProps<Item>>, "onScroll" | "onLayout" | "onContentSizeChange" | "ListHeaderComponent"> & {
  ref?: Ref<FlatList<Item>>;
  onScroll?: ScrollHandlerProcessed;
  onLayout?: FlatListProps<Item>["onLayout"];
  onContentSizeChange?: FlatListProps<Item>["onContentSizeChange"];
  composerInset?: SharedValue<number>;
  /** Reserve space in the layout so a short first turn can fill the space below it before it scrolls. */
  reserveInList?: boolean;
  /** A following thread with a reserve row keeps offset zero as the row grows and shrinks. */
  followingEnd?: boolean;
  /** Whether layout changes should keep the newest message in view. Read on the UI thread. */
  shouldFollow: () => boolean;
  /** A bot disclosure inserts list rows; a thread disclosure resizes its existing cell. */
  disclosureAddsRows?: boolean;
  /** Under the latest row (inverted). */
  ListHeaderComponent?: ReactElement;
}) {
  const insets = useContentStyleInsets();
  // Android inverts the scroller on both axes. Cells flip back, but their container padding still swaps sides.
  const mirrorPadding = android && props.inverted;
  // SAFETY: Animated.createAnimatedComponent(FlatList) preserves FlatList's generic Item parameter at runtime.
  const AnimatedTimelineList = BaseAnimatedFlatList as AnimatedList<Item>;
  const manualAnchor = useManualFeedAnchor();
  // Android also shifts its first visible row when an inverted list prepends entries. Let the tapped
  // header own that scroll until expansion settles; ordinary arrivals still use native anchoring.
  const manualPosition = android && disclosureAddsRows ? undefined : { minIndexForVisible: 0 };
  // FlatList skips the header when picking its anchor. Pinning the first message would counteract
  // the growing reserve and leave the message behind the composer until the next scroll correction.
  const readingPosition = reserveInList && followingEnd ? undefined : props.maintainVisibleContentPosition;

  const { viewport, scroll } = useViewportScroll(onScroll, manualAnchor);
  const refresh = viewport.refresh;

  const renderChatScroll = useCallback(
    (scrollProps: ScrollViewProps) =>
      android ? (
        <AndroidBotScroll {...scrollProps} />
      ) : (
        <IOSChatScrollView {...scrollProps} composerInset={composerInset} shouldFollow={shouldFollow} />
      ),
    [composerInset, shouldFollow],
  );

  return (
    <ImageViewportContext.Provider value={viewport}>
      <AnimatedTimelineList
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        windowSize={7}
        updateCellsBatchingPeriod={32}
        {...props}
        ListHeaderComponent={
          reserveInList || android ? (
            <>
              {ListHeaderComponent}
              {composerInset ? (
                <ThreadReserve bottom={insets.bottom} composerInset={composerInset} />
              ) : (
                <View style={{ height: insets.bottom }} />
              )}
            </>
          ) : (
            ListHeaderComponent
          )
        }
        nestedScrollEnabled
        // Android clipping detaches native WebViews inside inverted cells, even while React retains the row.
        // FlatList still virtualizes/unmounts distant turns; this only disables native view detachment.
        removeClippedSubviews={false}
        maintainVisibleContentPosition={manualAnchor ? manualPosition : readingPosition}
        onScroll={scroll}
        onLayout={(event) => {
          onLayout?.(event);
          refresh();
        }}
        onContentSizeChange={(width, height) => {
          onContentSizeChange?.(width, height);

          if (!manualAnchor) refresh();
        }}
        renderScrollComponent={reserveInList ? undefined : renderChatScroll}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        contentContainerStyle={[
          styles.page,
          contentContainerStyle,
          {
            paddingBottom: 16 + insets.top,
            paddingLeft: 16 + (mirrorPadding ? insets.right : insets.left),
            paddingRight: 16 + (mirrorPadding ? insets.left : insets.right),
          },
        ]}
      />
    </ImageViewportContext.Provider>
  );
}
