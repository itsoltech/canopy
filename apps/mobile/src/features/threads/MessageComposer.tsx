import { Text, View } from "react-native";
import { Provider, ui } from "@canopy/contracts";
import { useThreadVoice } from "../voice/useThreadVoice";
import type { ThreadCreation } from "../new-thread/thread-creations";
import { ComposerBox } from "./ComposerBox";
import { styles, useColors } from "../../ui/theme";
import { useAppearance } from "../../state/appearance";
import { useDevicePreferences } from "../settings/device-preferences";
import { AttachButton, AttachmentChips } from "../attachments/Attachments";
import { PasteTarget } from "../attachments/FileIntake";
import type { MessageDraft } from "../composer/useMessageDraft";
import type { PlayfulPrompt } from "../playful/PromptDecoration";
import { Skeleton } from "../../ui/Skeleton";
import { ComposerDockSurface, ComposerEnvironment, ComposerWorkerButton } from "../composer/ComposerDockSurface";
import { useComposerMotion } from "../composer/ComposerFold";
import { canStartShellInDraft, ComposerQuickTriggers } from "../composer/ComposerQuickTriggers";
import { useWorkerPresence } from "../computers/presence";
import { composerGeometry } from "../composer/geometry";
import type { useQuoteDraft } from "../quotes/useQuoteDraft";
import type { useComposerSettings } from "./useComposerSettings";
import { composerPending } from "@canopy/client-state/composer-pending";
import { DraftActions } from "../drafts/DraftActions";
import { DraftMoveNotice } from "../drafts/DraftMoveNotice";
import { PendingDraft } from "../drafts/PendingDraft";
import { ThreadContextUsage } from "./ThreadContextUsage";
import { ComposerControls, ComposerPickers } from "./ComposerModelControls";
import { Button, Notice } from "../../ui/components";
import { ReviewAccess } from "../composer/ReviewAccess";
import { sandboxShellUnavailable, startsWithShellCommand } from "./sandbox";
import { hasRoleMentions, ROLE_MENTIONS_OFF, type RoleScope } from "../agent-roles/roles";

interface MessageComposerProps {
  thread?: ui.Thread;
  prompt?: PlayfulPrompt;
  runningTurn?: ui.Turn;
  creation?: ThreadCreation;
  worker?: ui.Worker;
  state: ReturnType<typeof useComposerSettings>;
  message: MessageDraft;
  roles: RoleScope | undefined;
  quotes: ReturnType<typeof useQuoteDraft>;
  send: (delivery: ui.MessageDelivery) => void;
  stop: () => void;
  stopDisabled: boolean;
  disabled: boolean;
  busy: boolean;
  onDetails: () => void;
  compact?: boolean;
  onExpand?: () => void;
}

export function MessageComposer({
  thread,
  prompt,
  runningTurn,
  creation,
  worker,
  state,
  message,
  roles,
  quotes,
  send,
  stop,
  stopDisabled,
  disabled,
  busy,
  onDetails,
  compact = false,
  onExpand,
}: MessageComposerProps) {
  const { user } = useAppearance();
  const { values: deviceValues } = useDevicePreferences();
  const showContext = deviceValues.contextDisplay !== "off";
  const sandbox = thread?.sandboxProfile;
  const readonly = Boolean(message.persistent?.pendingSend);
  const locked = Boolean(disabled || busy || message.persistent?.locked || message.persistent?.reconciling);
  const voice = useThreadVoice({ thread, runningTurn, worker, state, message, creation, locked });
  // @roles written while roles were on, in a thread where they are off now: the gateway would refuse them.
  const rolesOff = !roles && hasRoleMentions(message.value.mentions);

  const primary =
    state.queueOnly || sandbox || user?.composer?.runningDelivery === ui.MessageDelivery.QUEUE
      ? ui.MessageDelivery.QUEUE
      : ui.MessageDelivery.STEER;

  function sendMessage(delivery: ui.MessageDelivery) {
    voice.beforeSend();
    send(delivery);
  }

  return (
    <>
      {state.unavailable && !message.persistent?.pendingSend && <UnavailableModel state={state} />}
      {rolesOff && <Notice>{ROLE_MENTIONS_OFF}</Notice>}
      <PasteTarget draft={message.files} disabled={locked}>
        <View>
          {message.persistent && <DraftActions draft={message.persistent} disabled={disabled || busy} />}
          <ComposerDockSurface>
            {voice.bar}
            <ComposerBox
              threadDock="existing"
              label="Message"
              placeholder="Message"
              prompt={prompt}
              compact={compact}
              pending={composerPending(0, message.files.files.length, message.value.mentions)}
              onExpand={onExpand}
              text={message.value.text}
              onChange={message.setText}
              badges={message.badges}
              shellUnavailable={sandbox ? sandboxShellUnavailable : undefined}
              beforeSend={voice.button}
              onSend={() => sendMessage(thread?.status === "running" ? primary : ui.MessageDelivery.QUEUE)}
              onAlternate={
                sandbox || state.queueOnly
                  ? undefined
                  : () =>
                      sendMessage(
                        primary === ui.MessageDelivery.QUEUE ? ui.MessageDelivery.STEER : ui.MessageDelivery.QUEUE,
                      )
              }
              primary={primary === ui.MessageDelivery.QUEUE ? "queue" : "steer"}
              onStop={stop}
              stopDisabled={stopDisabled}
              running={thread?.status === "running"}
              canSend={!state.unavailable || Boolean(message.persistent?.pendingSend)}
              disabled={disabled || Boolean(message.files.blocker) || rolesOff}
              busy={busy}
              readonly={readonly}
              files={message.files.ids.length + quotes.quotes.length}
              top={<ComposerAttachments message={message} />}
              attachment={
                <AttachButton draft={message.files} onFindReference={message.findReference} disabled={locked} />
              }
              contextUsage={showContext ? <ThreadContextUsage usage={thread?.contextUsage} /> : undefined}
              controls={<ComposerControls state={state} thread={thread} iconOnly={showContext} />}
            />
            <ComposerEnvironment compact={compact}>
              <ThreadEnvironment
                {...{ worker, thread, message, onDetails }}
                roles={Boolean(roles)}
                disabled={locked || rolesOff || Boolean(message.files.blocker)}
              />
              {thread && (
                <ReviewAccess
                  steering={!state.queueOnly && !sandbox && thread.status === "running" ? runningTurn : undefined}
                  thread={thread}
                  worker={worker}
                  permission={state.permissionMode}
                  model={state.current}
                  shell={startsWithShellCommand(message.value.text)}
                />
              )}
            </ComposerEnvironment>
          </ComposerDockSurface>
        </View>
      </PasteTarget>
      {message.persistent && <PendingDraft draft={message.persistent} />}
      <ComposerPickers state={state} sandbox={sandbox} threadId={thread?.id} />
    </>
  );
}

function UnavailableModel({ state }: { state: ReturnType<typeof useComposerSettings> }) {
  return (
    <View style={{ alignItems: "flex-start" }}>
      <Notice>This draft’s model is unavailable.</Notice>
      <Button
        size="sm"
        variant="ghost"
        title="Use thread model"
        onPress={() =>
          state.update({
            provider: Provider.UNSPECIFIED,
            providerProfileId: "",
            model: undefined,
            effort: undefined,
            serviceTier: undefined,
          })
        }
      />
    </View>
  );
}

function ThreadEnvironment({
  worker,
  thread,
  message,
  roles,
  disabled,
  onDetails,
}: {
  worker?: ui.Worker;
  thread?: ui.Thread;
  message: MessageDraft;
  roles: boolean;
  disabled: boolean;
  onDetails: () => void;
}) {
  const { focused, holding } = useComposerMotion();
  const presence = useWorkerPresence()(worker);
  const worktree = thread?.worktree;
  const branch = worktree?.branch;

  const label = ["Open thread details", worker?.name, worker && presence.status, branch && `worktree branch ${branch}`]
    .filter(Boolean)
    .join(", ");

  if (focused && !holding && !disabled && !message.persistent?.moved && !startsWithShellCommand(message.value.text)) {
    return (
      <ComposerQuickTriggers
        compact
        message={message}
        roles={roles}
        canShell={!thread?.sandboxProfile && canStartShellInDraft(message)}
      />
    );
  }

  return (
    <DraftMoveNotice draft={message.persistent}>
      {thread ? (
        <ComposerWorkerButton
          name={worker?.name ?? "Thread details"}
          status={worker && !presence.online ? presence.status : undefined}
          branch={branch}
          worktree={Boolean(worktree)}
          label={label}
          onPress={onDetails}
        />
      ) : (
        <Skeleton style={{ flex: 1, maxWidth: 100, height: composerGeometry.secondary }} />
      )}
    </DraftMoveNotice>
  );
}

function ComposerAttachments({ message }: { message: MessageDraft }) {
  const c = useColors();

  return (
    <>
      <AttachmentChips files={message.files.files} onRemove={message.remove} />
      {message.files.files
        .filter((file) => file.contextScope)
        .map((file) => (
          <Text key={file.key} accessibilityLiveRegion="polite" style={[styles.meta, { color: c.muted }]}>
            PR context: {file.contextScope}
          </Text>
        ))}
    </>
  );
}
