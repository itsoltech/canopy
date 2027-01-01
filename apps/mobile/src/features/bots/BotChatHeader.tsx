import { Platform } from "react-native";
import {
  interpolate,
  useAnimatedScrollHandler,
  useComposedEventHandler,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type ScrollHandlerProcessed,
  type SharedValue,
} from "react-native-reanimated";
import type { bots } from "@canopy/contracts";
import type { MascotState } from "@canopy/ui/mascot-expression";
import { sheetSpring, useReducedMotion } from "../../ui/motion";
import { COMPACT_DISTANCE, END_DISTANCE } from "../composer/useComposerScroll";
import { ChatIdentityHeader } from "../navigation/ChatIdentityHeader";
import { BotAvatar } from "./BotAvatar";

/** Follow native offsets through drags, momentum and Show latest, even when the composer stays open. */
export function useBotHeaderScroll(scroll: ScrollHandlerProcessed, distance: (offset: number) => number) {
  const reduced = useReducedMotion();
  const target = useSharedValue(1);

  const header = useAnimatedScrollHandler<{ moving?: boolean }>({
    onBeginDrag(_, gesture) {
      gesture.moving = true;
    },
    onMomentumBegin(_, gesture) {
      gesture.moving = true;
    },
    onScroll(event, gesture) {
      const away = distance(event.contentOffset.y);
      const open = interpolate(away, [END_DISTANCE, COMPACT_DISTANCE], [1, 0], "clamp");
      target.set(gesture.moving ? open : Math.round(open));
    },
    // Rest in a complete layout when the reader stops partway through the transition.
    onEndDrag(_, gesture) {
      gesture.moving = false;
      target.set(Math.round(target.get()));
    },
    onMomentumEnd(_, gesture) {
      gesture.moving = false;
      target.set(Math.round(target.get()));
    },
  });

  // Smooth large jumps between fling frames. Outside the transition range the target stays constant.
  const progress = useDerivedValue(() => {
    const open = target.get();

    return reduced ? Math.round(open) : withSpring(open, sheetSpring);
  });

  const onScroll = useComposedEventHandler([scroll, Platform.OS === "ios" ? header : null]);

  return { progress, onScroll };
}

export function BotChatHeader({
  bot,
  state,
  event,
  alive,
  progress,
  onDetails,
}: {
  bot: bots.Bot | undefined;
  state: MascotState;
  event: string | undefined;
  alive: boolean;
  progress: SharedValue<number>;
  onDetails: () => void;
}) {
  const name = bot?.configuration?.name || "Bot";

  return (
    <ChatIdentityHeader
      name={name}
      progress={progress}
      label={`View profile for ${name}`}
      loading={!bot}
      onPress={onDetails}
      fallbackAction={bot ? undefined : "Bot details"}
      renderAvatar={bot && ((size) => <BotAvatar bot={bot} state={state} event={event} size={size} alive={alive} />)}
    />
  );
}
