import { memo, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Pressable, Text } from "react-native";
import type { AgentMessage } from "@canopy/contracts";
import type { GitHubImage } from "@canopy/domain/github-images";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { streamingText } from "@canopy/ui/streaming";
import { Markdown } from "../../ui/markdown";
import { useColors, useTypography } from "../../ui/theme";
import { useMessageActions } from "./useMessageActions";
import { ThreadFileLinks } from "../files/ThreadFileLinks";
import { MessageImage } from "./MessageImage";
import { GalleryViewer } from "../attachments/GalleryViewer";
import { splitReplySuggestions } from "@canopy/domain/reply-suggestions";
import { ReplyMessageContext } from "./ReplySuggestions";
import { ThreadMessageSwipe } from "./ThreadMessageSwipe";

/** Agent prose stays primary reading content, inside work folds and in the answer slot (web: AgentMessageView). */
export const AgentMessageView = memo(function AgentMessageView({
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

  const renderImage = useCallback(
    (value: GitHubImage) => (
      <MessageImage {...{ value, message, streaming }} onOpen={(image) => setSelected(message.images.indexOf(image))} />
    ),
    [message, streaming],
  );

  return (
    <ThreadFileLinks itemId={itemId}>
      <ThreadMessageSwipe at={completedAt} onReply={actions.reply}>
        <Pressable {...actions.trigger} accessibilityState={{ busy: streaming }}>
          <Markdown text={visibleText} selectable={!actions.available} image={renderImage} />
          {message.imageError ? (
            <Text accessibilityRole="alert" style={[type.small, { color: colors.muted, marginTop: 8 }]}>
              {message.imageError}
            </Text>
          ) : null}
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
});
