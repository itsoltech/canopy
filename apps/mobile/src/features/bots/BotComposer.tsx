import { useWindowDimensions } from "react-native";
import { Provider, type bots } from "@canopy/contracts";
import { useOverview } from "../../state/overview";
import { VoiceBar } from "../voice/VoiceBar";
import { VoiceButton } from "../voice/VoiceButton";
import { canChooseVoice, useVoiceCall, type VoiceSession } from "../voice/useVoiceCall";
import { ComposerBox } from "../threads/ComposerBox";
import type { useBotMessage } from "./useBotMessage";
import { AttachButton, AttachmentChips } from "../attachments/Attachments";
import { PasteTarget } from "../attachments/FileIntake";
import { Button, IconButton, Notice } from "../../ui/components";

export function BotComposer({
  bot,
  message,
  compact,
  disabled,
  running,
  stopping,
  onExpand,
  onStop,
}: {
  bot?: bots.Bot;
  message: ReturnType<typeof useBotMessage>;
  compact: boolean;
  disabled: boolean;
  running: boolean;
  stopping: boolean;
  onExpand: () => void;
  onStop: () => void;
}) {
  const { draft, quotes, busy } = message;
  const { width } = useWindowDimensions();
  const name = bot?.configuration?.name;
  const config = bot?.configuration;
  const enabled = config?.provider === Provider.CODEX && !bot?.archived;
  const voice = useVoiceCall("bot", enabled ? bot?.id : undefined);

  const voiceButton = (retry = false) =>
    enabled && !voice.active && !running ? (
      <BotVoiceButton
        config={config}
        session={voice}
        retry={retry}
        disabled={disabled || busy || stopping || !message.loaded}
      />
    ) : null;

  return (
    <>
      {message.draftAction ? (
        <Button
          title={message.draftAction}
          variant="ghost"
          size="sm"
          disabled={disabled || busy || Boolean(draft.files.blocker)}
          onPress={message.reloadDraft}
        />
      ) : null}
      <VoiceBar session={voice} retry={voiceButton(true)} />
      {!busy && <AttachmentChips files={draft.files.files} onRemove={draft.remove} />}
      {draft.files.blocker ? <Notice>{draft.files.blocker}</Notice> : null}
      <PasteTarget draft={draft.files} disabled={disabled || busy || !message.loaded}>
        <ComposerBox
          compact={compact}
          inline
          onExpand={onExpand}
          placeholder={width >= 480 && name && name.length <= 24 ? `Message ${name}` : "Message"}
          text={busy ? "" : draft.value.text}
          onChange={message.changeText}
          badges={busy ? { ...draft.badges, mentions: [], quotes: [] } : draft.badges}
          files={busy ? 0 : quotes.length + draft.files.files.length}
          attachment={<AttachButton draft={draft.files} disabled={disabled || busy || !message.loaded} hitSlop={6} />}
          beforeSend={
            running && !voice.active ? (
              <IconButton
                icon="stop"
                label="Stop reply"
                size="sm"
                style={{ width: 36, height: 36, borderRadius: 18 }}
                disabled={disabled}
                busy={stopping}
                onPress={onStop}
              />
            ) : (
              voiceButton()
            )
          }
          canSend={!draft.files.blocker && message.loaded}
          shellCommands={false}
          label="Message to your bot"
          onSend={() => void message.send()}
          disabled={disabled || !message.loaded}
          busy={busy}
        />
      </PasteTarget>
    </>
  );
}

function BotVoiceButton({
  config,
  session,
  retry,
  disabled,
}: {
  config: bots.BotConfiguration;
  session: VoiceSession;
  retry: boolean;
  disabled: boolean;
}) {
  const worker = useOverview().workers.find((entry) => entry.id === config.workerId);

  return (
    <VoiceButton
      retry={retry}
      selectable={canChooseVoice(worker, config.providerInstance)}
      disabled={disabled || !session.ready || worker?.online === false}
      start={session.start}
    />
  );
}
