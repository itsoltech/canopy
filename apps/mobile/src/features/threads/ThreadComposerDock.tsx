import { useLayoutEffect, type ReactNode, type RefObject } from "react";
import { Text, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { SkeletonScope } from "../../ui/Skeleton";
import { styles, useColors } from "../../ui/theme";
import { useThreadRoleScope } from "../agent-roles/roles";
import { FloatingComposer } from "../composer/FloatingComposer";
import { MentionSuggestions } from "../composer/MentionSuggestions";
import type { useFloatingComposer } from "../composer/useFloatingComposer";
import type { MobileComposerState } from "../drafts/store";
import { usePersistentMessage } from "../drafts/usePersistentMessage";
import { useContextDraft } from "../github/useContextDraft";
import { ImportedThreadComposer } from "../imports/ImportedThreadComposer";
import { useQuoteDraft } from "../quotes/useQuoteDraft";
import { ArchivedThreadState } from "./ArchivedThreadState";
import { MessageComposer } from "./MessageComposer";
import { RemovedWorktree } from "./RemovedWorktree";
import type { ThreadState } from "./ThreadScreen";

export interface ThreadComposerBridge {
  readonly message: ReturnType<typeof usePersistentMessage>;
  readonly quotes: ReturnType<typeof useQuoteDraft>;
}

type ComposerControl = ReturnType<typeof useFloatingComposer<ui.Turn>> & {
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
  bridge,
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
  const quotes = useQuoteDraft(undefined, {}, message);
  useContextDraft(id, message, state.setError);

  useLayoutEffect(() => {
    bridge.current = { message, quotes };
  }, [bridge, message, quotes]);

  return (
    <FloatingComposer
      motion={composer.motion}
      coverage={state.following.composerInset}
      resizeInset
      onLayout={composer.measure}
      onExpand={composer.expand}
      onLatest={state.following.atBottom ? undefined : composer.showLatest}
      overlay={<ThreadComposerOverlay state={state} message={message} />}
      accessory={accessory}
      tray={tray}
    >
      <ThreadComposer state={state} composer={composer} message={message} quotes={quotes} />
    </FloatingComposer>
  );
}

function ThreadComposer({
  state,
  composer,
  message,
  quotes,
}: {
  state: ThreadState;
  composer: ComposerControl;
  message: ReturnType<typeof usePersistentMessage>;
  quotes: ReturnType<typeof useQuoteDraft>;
}) {
  if (state.worktreeRemoved && state.thread) return <RemovedWorktree key={state.thread.id} thread={state.thread} />;

  if (state.archived && state.thread) return <ArchivedThreadState key={state.thread.id} thread={state.thread} />;

  return (
    <ImportedThreadComposer thread={state.thread} disabled={state.blocked}>
      <SkeletonScope loading={!state.thread}>
        <MessageComposer
          compact={composer.compact}
          onExpand={composer.expand}
          thread={state.thread}
          state={state.settings}
          worker={state.worker}
          message={message}
          quotes={quotes}
          send={(delivery, choices) => void state.send(delivery, choices)}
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
}: {
  state: ThreadState;
  message: ReturnType<typeof usePersistentMessage>;
}) {
  const { thread } = state;
  const c = useColors();
  const roles = useThreadRoleScope(thread);

  if (state.archived || state.worktreeRemoved) return null;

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

  if (!message.trigger) return null;

  return (
    <MentionSuggestions
      scope={thread ? create(ui.MentionScopeSchema, { threadId: thread.id }) : undefined}
      roles={roles}
      trigger={message.trigger}
      onPick={(option) => message.pickMention(option.mention)}
    />
  );
}
