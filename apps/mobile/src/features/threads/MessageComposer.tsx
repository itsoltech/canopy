import { ScrollView, Text, View } from "react-native";
import { Provider, ui, type SandboxProfileBinding } from "@canopy/contracts";
import type { ComposerPick } from "@canopy/client-state/composer-choices";
import { ComposerBox, ComposerPill } from "./ComposerBox";
import { styles, useColors } from "../../ui/theme";
import { useAppearance } from "../../state/appearance";
import { permissionLabel, permissionLook } from "./permissions";
import { AttachButton, AttachmentChips } from "../attachments/Attachments";
import { PasteTarget } from "../attachments/FileIntake";
import type { MessageDraft } from "../composer/useMessageDraft";
import { Skeleton } from "../../ui/Skeleton";
import { ComposerFold, useComposerMotion } from "../composer/ComposerFold";
import { composerGeometry } from "../composer/geometry";
import type { useQuoteDraft } from "../quotes/useQuoteDraft";
import type { useComposerSettings } from "./useComposerSettings";
import { composerPending } from "@canopy/client-state/composer-pending";
import { DraftActions } from "../drafts/DraftActions";
import { DraftMoveNotice } from "../drafts/DraftMoveNotice";
import { PendingDraft } from "../drafts/PendingDraft";
import { ThreadContextUsage } from "./ThreadContextUsage";
import { UsageWarning } from "./UsageWarning";
import { ComposerControls, ComposerPickers } from "./ComposerModelControls";
import { Button, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { sandboxProfileLabel, sandboxShellUnavailable } from "./sandbox";
import { hasRoleMentions, ROLE_MENTIONS_OFF, useThreadRoleScope } from "../agent-roles/roles";

export function MessageComposer({
  thread,
  worker,
  state,
  message,
  quotes,
  send,
  stop,
  stopDisabled,
  disabled,
  busy,
  onDetails,
  compact = false,
  onExpand,
}: {
  thread?: ui.Thread;
  worker?: ui.Worker;
  state: ReturnType<typeof useComposerSettings>;
  message: MessageDraft;
  quotes: ReturnType<typeof useQuoteDraft>;
  send: (delivery: ui.MessageDelivery, choices: ComposerPick) => void;
  stop: () => void;
  stopDisabled: boolean;
  disabled: boolean;
  busy: boolean;
  onDetails: () => void;
  compact?: boolean;
  onExpand?: () => void;
}) {
  const { user } = useAppearance();
  const { focused } = useComposerMotion();
  const sandbox = thread?.sandboxProfile;
  const roles = useThreadRoleScope(thread);
  // @roles written while roles were on, in a thread where they are off now: the gateway would refuse them.
  const rolesOff = !roles && hasRoleMentions(message.value.mentions);

  const primary =
    state.queueOnly || sandbox || user?.composer?.runningDelivery === ui.MessageDelivery.QUEUE
      ? ui.MessageDelivery.QUEUE
      : ui.MessageDelivery.STEER;

  return (
    <>
      {state.unavailable && !message.persistent?.pendingSend && <UnavailableModel state={state} />}
      <UsageWarning usage={state.usage} />
      {rolesOff && <Notice>{ROLE_MENTIONS_OFF}</Notice>}
      <PasteTarget draft={message.files}>
        <ComposerBox
          drafts={message.persistent && <DraftActions draft={message.persistent} disabled={disabled || busy} />}
          compact={compact}
          pending={composerPending(0, message.files.files.length, message.value.mentions)}
          onExpand={onExpand}
          text={message.value.text}
          onChange={message.setText}
          badges={message.badges}
          triggers
          roleHints={Boolean(roles)}
          shellUnavailable={sandbox ? sandboxShellUnavailable : undefined}
          onSend={() => send(thread?.status === "running" ? primary : ui.MessageDelivery.QUEUE, state.override)}
          onAlternate={
            sandbox || state.queueOnly
              ? undefined
              : () =>
                  send(
                    primary === ui.MessageDelivery.QUEUE ? ui.MessageDelivery.STEER : ui.MessageDelivery.QUEUE,
                    state.override,
                  )
          }
          primary={primary === ui.MessageDelivery.QUEUE ? "queue" : "steer"}
          onStop={stop}
          stopDisabled={stopDisabled}
          running={thread?.status === "running"}
          canSend={!state.unavailable || Boolean(message.persistent?.pendingSend)}
          disabled={disabled || Boolean(message.files.blocker) || rolesOff}
          busy={busy}
          readonly={Boolean(message.persistent?.pendingSend)}
          files={message.files.ids.length + quotes.quotes.length}
          top={<ComposerAttachments message={message} />}
          attachment={
            <View style={[styles.row, { gap: 4 }]}>
              <AttachButton
                draft={message.files}
                onFindReference={message.findReference}
                disabled={disabled || busy || Boolean(message.persistent?.pendingSend)}
              />
              <ThreadContextUsage usage={thread?.contextUsage} />
            </View>
          }
          controls={<ComposerControls state={state} thread={thread} />}
        />
      </PasteTarget>
      {/* Only this secondary row gives its height to the field while writing. */}
      <ComposerFold open={!compact && !focused} expandedHeight={composerGeometry.secondary}>
        <View style={[styles.row, { justifyContent: "space-between", paddingHorizontal: 6 }]}>
          <DraftMoveNotice draft={message.persistent}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.row}
              style={{ flex: 1 }}
            >
              {worker ? (
                <ComposerPill icon="computer-desktop" title={worker.name} onPress={onDetails} />
              ) : (
                <Skeleton style={{ width: 100, height: composerGeometry.secondary }} />
              )}
            </ScrollView>
          </DraftMoveNotice>
          <ComposerPermission state={state} sandbox={sandbox} />
        </View>
      </ComposerFold>
      {message.persistent && <PendingDraft draft={message.persistent} />}
      <ComposerPickers state={state} allowPermission={!sandbox} />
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

function ComposerPermission({
  state,
  sandbox,
}: {
  state: ReturnType<typeof useComposerSettings>;
  sandbox?: SandboxProfileBinding;
}) {
  const c = useColors();

  if (!sandbox) {
    const look = permissionLook(state.permissionMode);

    return (
      <ComposerPill
        icon={look.icon}
        title={permissionLabel(state.permissionMode)}
        warning={look.tone === "warning"}
        danger={look.tone === "danger"}
        onPress={() => state.setPicker("permission")}
      />
    );
  }

  return (
    <View style={[styles.row, { maxWidth: "74%", gap: 4, paddingHorizontal: 6 }]}>
      <Icon name="shield-exclamation" size={14} color={c.warning} />
      <Text numberOfLines={1} style={[styles.meta, { color: c.warning, flexShrink: 1 }]}>
        {sandboxProfileLabel(sandbox)}
      </Text>
    </View>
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
