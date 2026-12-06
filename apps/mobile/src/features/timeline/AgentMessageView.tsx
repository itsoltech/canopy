import { useContext, useEffect, useMemo, useState } from "react";
import { Animated, Pressable, Text } from "react-native";
import type { AgentMessage } from "@canopy/contracts";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { streamingText } from "@canopy/ui/streaming";
import { Markdown } from "../../ui/markdown";
import { useReducedMotion } from "../../ui/motion";
import { useColors, useTypography } from "../../ui/theme";
import { useMessageActions } from "./useMessageActions";
import { useAppActive } from "../../ui/active";
import { useViewportVisibility } from "../../ui/viewport";
import { ThreadFileLinks } from "../files/ThreadFileLinks";
import { MessageImage } from "./MessageImage";
import { GalleryViewer } from "../attachments/GalleryViewer";
import { splitReplySuggestions } from "@canopy/domain/reply-suggestions";
import { ReplyMessageContext } from "./ReplySuggestions";
import { ThreadMessageSwipe } from "./ThreadMessageSwipe";

/** Agent prose stays primary reading content, inside work folds and in the answer slot (web: AgentMessageView). */
export function AgentMessageView({
  message,
  streaming,
  itemId,
  completedAt,
}: {
  message: AgentMessage;
  streaming: boolean;
  itemId: string;
  completedAt?: Timestamp | undefined;
}) {
  const replies = useContext(ReplyMessageContext);
  const final = replies.itemId === itemId;

  const text = useMemo(() => (final ? splitReplySuggestions(message.text).text : message.text), [final, message.text]);

  useEffect(() => {
    if (final) replies.resolve(itemId, message.text);
  }, [final, itemId, message.text, replies]);
  const visibleText = streamingText(text, streaming);
  const actions = useMessageActions(visibleText, "agent_message", { at: completedAt });
  const colors = useColors();
  const type = useTypography();
  const [selected, setSelected] = useState<number>();

  return (
    <ThreadFileLinks itemId={itemId}>
      <ThreadMessageSwipe at={completedAt} onReply={actions.reply}>
        <Pressable {...actions.trigger} accessibilityState={{ busy: streaming }}>
          <Markdown
            text={visibleText}
            selectable={!actions.available}
            image={(value) => (
              <MessageImage
                {...{ value, message, streaming }}
                onOpen={(image) => setSelected(message.images.indexOf(image))}
              />
            )}
          />
          {message.imageError ? (
            <Text accessibilityRole="alert" style={[type.small, { color: colors.muted, marginTop: 8 }]}>
              {message.imageError}
            </Text>
          ) : null}
          {streaming && <Caret />}
        </Pressable>
      </ThreadMessageSwipe>
      {actions.menu}
      {selected !== undefined ? (
        <GalleryViewer
          images={message.images}
          selected={selected}
          onSelect={setSelected}
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </ThreadFileLinks>
  );
}

/** The breathing caret after streaming text; still under reduced motion. */
function Caret() {
  const c = useColors();
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(1));
  const { ref, visible, onLayout } = useViewportVisibility();
  const active = useAppActive() && visible;

  useEffect(() => {
    if (reduced || !active) {
      opacity.setValue(1);

      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.3, duration: 700, useNativeDriver: true, isInteraction: false }),
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true, isInteraction: false }),
      ]),
    );

    loop.start();

    return () => loop.stop();
  }, [opacity, reduced, active]);

  return (
    <Animated.View
      ref={ref}
      onLayout={onLayout}
      collapsable={false}
      accessible={false}
      style={{ marginTop: 4, width: 6, height: 16, borderRadius: 2, backgroundColor: c.faint, opacity }}
    />
  );
}
