import { useLayoutEffect, useMemo, type ReactNode, type RefObject } from "react";
import { Text, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import type { PlayfulMode } from "@canopy/client-state/playful";
import { ui } from "@canopy/contracts";
import { SkeletonScope } from "../../ui/Skeleton";
import { styles, useColors } from "../../ui/theme";
import { Button } from "../../ui/Button";
import { hasRoleMentions, useThreadRoleScope, type RoleScope } from "../agent-roles/roles";
import { ComposerKeyboardTriggers } from "../composer/ComposerQuickTriggers";
import { useComposerMotion } from "../composer/ComposerFold";
import { FloatingComposer } from "../composer/FloatingComposer";
import { MentionSuggestions } from "../composer/MentionSuggestions";
import type { useFloatingComposer } from "../composer/useFloatingComposer";
import type { MobileComposerState } from "../drafts/store";
import { usePersistentMessage } from "../drafts/usePersistentMessage";
import { useContextDraft } from "../github/useContextDraft";
import { ImportedThreadComposer } from "../imports/ImportedThreadComposer";
import { usePlayful } from "../playful/mode";
import type { PlayfulPrompt } from "../playful/PromptDecoration";
import { useQuoteDraft } from "../quotes/useQuoteDraft";
import { ArchivedThreadState } from "./ArchivedThreadState";
import { MessageComposer } from "./MessageComposer";
import { RemovedWorktree } from "./RemovedWorktree";
import { startsWithShellCommand } from "./sandbox";
import type { ThreadState } from "./ThreadScreen";
import type { TimelineRow } from "./timeline-entries";

export interface ThreadComposerBridge {
  readonly message: ReturnType<typeof usePersistentMessage>;
  readonly quotes: ReturnType<typeof useQuoteDraft>;
}

type ComposerControl = ReturnType<typeof useFloatingComposer<TimelineRow>> & {
  showLatest: () => void;
};

/**
 * Owns keystroke-frequency draft/caret/trigger subscriptions so typing never re-renders the thread timeline,
 * header, tray or sheets.
 */
export function ThreadComposerDock({
  id,
  draft,
  visible,
  state,
  composer,
  bridge: bridgeRef,
  accessory,
  tray,
}: {
  id: string;
  draft: MobileComposerState;
  visible: boolean;
  state: ThreadState;
  composer: ComposerControl;
  bridge: RefObject<ThreadComposerBridge | null>;
  accessory: ReactNode;
  tray: ReactNode;
}) {
  const message = usePersistentMessage(draft, visible);
  const roles = useThreadRoleScope(state.thread);
  const quotes = useQuoteDraft(undefined, {}, message);
  const { quoting, quotePending, returnToAnswer } = state.requests;
  useContextDraft(id, message, state.setError);

  useLayoutEffect(() => {
    bridgeRef.current = { message, quotes };
  }, [bridgeRef, message, quotes]);

  return (
    <FloatingComposer
      motion={composer.motion}
      coverage={state.following.composerInset}
      resizeInset
      onLayout={composer.measure}
      onExpand={composer.expand}
      onLatest={state.following.atBottom ? undefined : composer.showLatest}
      overlay={!quoting && <ThreadComposerOverlay state={state} message={message} roles={roles} />}
      shortcuts={
        !quoting &&
        !state.archived &&
        !state.worktreeRemoved &&
        state.thread?.import?.mode !== "history" && (
          <ComposerKeyboardTriggers
            message={message}
            roles={Boolean(roles)}
            shell={!state.thread?.sandboxProfile}
            disabled={
              composer.compact ||
              state.blocked ||
              state.draftLocked ||
              Boolean(message.files.blocker) ||
              (!roles && hasRoleMentions(message.value.mentions))
            }
          />
        )
      }
      accessory={accessory}
      tray={tray}
    >
      {quoting ? (
        <QuotePrompt pending={quotePending} onClose={returnToAnswer} />
      ) : (
        <ThreadComposer state={state} composer={composer} message={message} roles={roles} quotes={quotes} />
      )}
    </FloatingComposer>
  );
}

function QuotePrompt({ pending, onClose }: { pending: boolean; onClose: () => void }) {
  const c = useColors();

  return (
    <View style={[styles.row, { gap: 8, minHeight: 48 }]}>
      <Text accessibilityLiveRegion="polite" style={[styles.meta, { color: c.text, flex: 1 }]}>
        {pending ? "Touch and hold a message to quote it in your answer." : "This request is no longer pending."}
      </Text>
      <Button title={pending ? "Return to answer" : "Close"} size="sm" onPress={onClose} />
    </View>
  );
}

function threadPrompt(state: ThreadState, mode: PlayfulMode, running: boolean): PlayfulPrompt | undefined {
  const { thread, snapshot } = state;

  if (
    !mode.enabled ||
    !thread ||
    !snapshot ||
    !state.threadVisible ||
    state.details ||
    state.editing ||
    state.settings.picker ||
    state.blocked ||
    state.draftLocked ||
    state.error ||
    state.rewind.error ||
    state.rewind.selected ||
    state.stream.connection !== "live" ||
    state.worker?.online === false ||
    state.worker?.memoryPressure ||
    thread.pendingInteractions ||
    thread.hasPendingRequests ||
    thread.policyPausedTurnId ||
    state.requests.requests.length ||
    snapshot.secrets.some((secret) => secret.status === "pending")
  )
    return;

  const quiet = !running && !state.hasDraft && !state.activeSubagents.length && !state.queue.rows.length;

  return {
    threadId: thread.id,
    idleSince: quiet ? mode.idleSince(thread) : undefined,
  };
}

function ThreadComposer({
  state,
  composer,
  message,
  roles,
  quotes,
}: {
  state: ThreadState;
  composer: ComposerControl;
  message: ReturnType<typeof usePersistentMessage>;
  roles: RoleScope | undefined;
  quotes: ReturnType<typeof useQuoteDraft>;
}) {
  const turns = state.snapshot?.turns;
  const runningTurn = useMemo(() => turns?.findLast((turn) => !turn.inherited && turn.status === "running"), [turns]);
  const mode = usePlayful();
  const prompt = threadPrompt(state, mode, Boolean(runningTurn));

  if (state.worktreeRemoved && state.thread) return <RemovedWorktree key={state.thread.id} thread={state.thread} />;

  if (state.archived && state.thread) return <ArchivedThreadState key={state.thread.id} thread={state.thread} />;

  return (
    <ImportedThreadComposer thread={state.thread} disabled={state.blocked}>
      <SkeletonScope loading={!state.thread}>
        <MessageComposer
          prompt={prompt}
          compact={composer.compact}
          onExpand={composer.expand}
          thread={state.thread}
          runningTurn={runningTurn}
          creation={state.creation}
          state={state.settings}
          worker={state.worker}
          message={message}
          roles={roles}
          quotes={quotes}
          send={(delivery) => void state.send(delivery)}
          stop={() => void state.stop()}
          stopDisabled={state.stopDisabled}
          disabled={state.blocked}
          busy={state.busy}
          onDetails={() => state.setDetails(true)}
        />
      </SkeletonScope>
    </ImportedThreadComposer>
  );
}

function ThreadComposerOverlay({
  state,
  message,
  roles,
}: {
  state: ThreadState;
  message: ReturnType<typeof usePersistentMessage>;
  roles: RoleScope | undefined;
}) {
  const { thread } = state;
  const c = useColors();
  const { focused } = useComposerMotion();

  if (state.archived || state.worktreeRemoved || thread?.import?.mode === "history") return null;

  if (state.busy && state.waiting)
    return (
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          bottom: 4,
          right: 0,
          maxWidth: "100%",
          borderRadius: 8,
          backgroundColor: c.surface,
        }}
      >
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={2}
          style={[styles.meta, { color: c.muted, paddingHorizontal: 8, paddingVertical: 4 }]}
        >
          Still waiting for {state.home.name || "this computer"}…
        </Text>
      </View>
    );

  if (!focused || state.blocked || state.draftLocked || !message.trigger || startsWithShellCommand(message.value.text))
    return null;

  return (
    <MentionSuggestions
      scope={thread ? create(ui.MentionScopeSchema, { threadId: thread.id }) : undefined}
      roles={roles}
      trigger={message.trigger}
      onPick={(option) => message.pickMention(option.mention)}
    />
  );
}
