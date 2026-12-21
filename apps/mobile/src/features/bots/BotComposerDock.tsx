import { useLayoutEffect, type RefObject } from "react";
import type { bots } from "@canopy/contracts";
import type { BotTimelineRow, ChatMessageView } from "@canopy/domain/bot-chat";
import { Notice } from "../../ui/components";
import { FloatingComposer } from "../composer/FloatingComposer";
import type { useFloatingComposer } from "../composer/useFloatingComposer";
import type { BotComposerState } from "./composer-state";
import { BotChatPreview } from "../preview/BotChatPreview";
import { BotComposer } from "./BotComposer";
import { BotMentionSuggestions } from "./BotMentionSuggestions";
import { useBotMessage } from "./useBotMessage";

export interface BotComposerBridge {
  readonly reply: (message: ChatMessageView) => void;
  readonly appendLearnPrompt: (prompt: string) => void;
  readonly maxFileBytes: number;
  readonly addIntake: ReturnType<typeof useBotMessage>["draft"]["files"]["addIntake"];
}

/**
 * Owns keystroke-frequency draft/caret/trigger subscriptions for BotChatScreen so typing never re-renders
 * the chat timeline, bubbles, header or details sheet.
 */
export function BotComposerDock({
  id,
  composerState,
  bot,
  live,
  online,
  lastSentSeq,
  hasConversation,
  previewTurns,
  running,
  stopping,
  onStop,
  onSend,
  composer,
  atBottom,
  findingError,
  homeAway,
  homeName,
  homeStatus,
  bridge: bridgeRef,
}: {
  id: string;
  composerState: BotComposerState;
  bot?: bots.Bot;
  live: boolean;
  online: boolean;
  lastSentSeq: bigint;
  hasConversation: boolean;
  previewTurns: bots.BotPreviewTurn[];
  running: boolean;
  stopping: boolean;
  onStop: () => Promise<void>;
  onSend: () => void;
  composer: ReturnType<typeof useFloatingComposer<BotTimelineRow>>;
  atBottom: boolean;
  findingError: string;
  homeAway: boolean;
  homeName: string;
  homeStatus: string;
  bridge: RefObject<BotComposerBridge | null>;
}) {
  const message = useBotMessage(composerState, live, lastSentSeq, onSend, bot?.configuration?.name || "Bot");
  const { draft, busy, error, setError } = message;

  useLayoutEffect(() => {
    bridgeRef.current = {
      reply: message.reply,
      appendLearnPrompt(prompt: string) {
        if (!draft.value.text.endsWith(prompt)) draft.appendText(prompt);
      },
      maxFileBytes: draft.files.maxFileBytes,
      addIntake: draft.files.addIntake,
    };
  }, [bridgeRef, message.reply, draft]);

  return (
    <FloatingComposer
      overlay={
        <BotMentionSuggestions
          id={id}
          trigger={draft.trigger}
          disabled={!live || busy}
          onPick={(option) => draft.pickMention(option.mention)}
        />
      }
      accessory={previewTurns.length ? <BotChatPreview botId={id} turns={previewTurns} /> : null}
      onAccessoryLayout={composer.measureAccessory}
      motion={composer.motion}
      onLayout={composer.measure}
      onExpand={composer.expand}
      onLatest={atBottom ? undefined : composer.showLatest}
    >
      {!!findingError && <Notice error>{findingError}</Notice>}
      {error ? <Notice error>{error}</Notice> : null}
      {homeAway && (
        <Notice>
          {homeName} · {homeStatus}. Read only until it reconnects.
        </Notice>
      )}
      <BotComposer
        bot={bot}
        message={message}
        compact={composer.compact}
        onExpand={composer.expand}
        running={running}
        stopping={stopping}
        onStop={() => {
          if (live) void onStop().catch(() => setError("Could not stop the reply. Check the connection and retry."));
        }}
        disabled={!live || !online || !hasConversation}
      />
    </FloatingComposer>
  );
}
