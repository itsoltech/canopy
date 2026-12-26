import { usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Redirect } from "expo-router";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { ProjectMark } from "../../ui/ProjectMark";
import { useContentStyleInsets } from "../../ui/ScreenFrame";
import { Skeleton, SkeletonScope } from "../../ui/Skeleton";
import { useColors, useTypography } from "../../ui/theme";
import { DropZone } from "../attachments/FileIntake";
import { ChatKeyboard } from "../composer/ChatKeyboard";
import type { ComposerMotion } from "../composer/ComposerFold";
import { FloatingComposer } from "../composer/FloatingComposer";
import { useComposerWriting } from "../composer/useComposerWriting";
import { composerGeometry, composerShortcutHeight, threadComposerHeight } from "../composer/geometry";
import { MentionSuggestions } from "../composer/MentionSuggestions";
import { DraftMoveNotice } from "../drafts/DraftMoveNotice";
import { PendingDraft } from "../drafts/PendingDraft";
import { ChatBlurTarget } from "../navigation/ChatBlurTarget";
import { ChatHeaderFrame, useChatHeaderGlass } from "../navigation/ChatHeaderFrame";
import { ChatScreenFrame } from "../navigation/ChatScreenFrame";
import { startsWithShellCommand } from "../threads/sandbox";
import { FailureDetails } from "./FailureDetails";
import { NewThreadDock, type NewThreadMenu } from "./NewThreadDock";
import { ComposerKeyboardTriggers } from "../composer/ComposerQuickTriggers";
import { NewThreadHero } from "./NewThreadHero";
import { NewThreadSheets } from "./NewThreadSheets";
import { DraftActionsLane, NewThreadTasks } from "./NewThreadTasks";
import { hasDraftMessage } from "./useResumeDraft";
import { DiscoveryDraftGate } from "./DiscoveryDraftGate";
import { useDraftRoute, type DraftOrigin } from "./useDraftRoute";
import { useGuide } from "../explore/actions";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

const idle = () => {};

function dismissKeyboard() {
  Keyboard.dismiss();
  void KeyboardController.dismiss();
}

function useNewThreadMotion(leaving: boolean) {
  const reduced = useReducedMotion();
  const [focused, setFocused] = useState(false);
  const initialHeight = threadComposerHeight + composerShortcutHeight + composerGeometry.environment + 4;
  const [height, setHeight] = useState(initialHeight);
  const [accessoryHeight, setAccessoryHeight] = useState(0);
  const measured = useRef(initialHeight);
  const progress = useSharedValue(1);
  const writing = useSharedValue(0);
  const room = useSharedValue(0);
  const shifting = useSharedValue(false);

  const settle = useCallback(() => {
    if (!shifting.get()) setHeight((prev) => (Math.abs(measured.current - prev) >= 1 ? measured.current : prev));
  }, [shifting]);

  useComposerWriting(focused || leaving, writing, shifting, settle);
  useEffect(() => {
    if (!leaving) progress.set(1);
  }, [leaving, progress]);

  const composerMotion: ComposerMotion = useMemo(
    () => ({ progress, writing, room, focused, onFocus: setFocused, holding: leaving }),
    [progress, writing, room, focused, leaving],
  );

  async function fold() {
    const animation = new Promise<void>((resolve) => {
      progress.set(
        withTiming(0, { duration: reduced ? 0 : motion.medium, easing: smoothOut }, () => {
          scheduleOnRN(resolve);
        }),
      );
    });

    await Promise.all([animation, KeyboardController.dismiss().catch(() => {})]);
  }

  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      measured.current = event.nativeEvent.layout.height;
      settle();
    },
    [settle],
  );

  return {
    focused,
    fold,
    height,
    reserve: height + accessoryHeight,
    motion: composerMotion,
    measure,
    measureAccessory: setAccessoryHeight,
  };
}

/** Empty thread frame: project capsule in the header, quick triggers above a thumb-zone composer dock. */
export function NewThreadScreen() {
  const { session } = useSession();
  const route = useDraftRoute();

  if (!session) return <Redirect href="/pair" />;

  if (route.pending) return <DiscoveryDraftGate input={route.pending} finish={route.finish} />;

  return <NewThreadComposer key={route.key} origin={route.origin} />;
}

function NewThreadComposer({ origin: initial }: { origin: DraftOrigin }) {
  const [origin] = useState(initial);
  const state = useNewThread(origin);
  const insets = useContentStyleInsets();
  const composer = useNewThreadMotion(state.busy);
  const [picker, setPicker] = useState<NewThreadMenu>();
  const { project, message } = state;

  const locked = state.initialLoading || state.busy || Boolean(message.persistent?.pendingCreate);
  const advisorDisabled = state.busy || !message.persistent || Boolean(message.persistent.pendingCreate);
  const empty = !hasDraftMessage(message.persistent);
  const isShell = startsWithShellCommand(message.value.text);

  return (
    <ChatScreenFrame
      blurContent={false}
      header={
        <NewThreadHeader
          project={project}
          loading={state.initialLoading}
          disabled={state.initialLoading || state.workspaceDraft.branchSwitch.busy}
          onPickProject={(anchor) => setPicker({ kind: "project", anchor })}
        />
      }
    >
      <ChatKeyboard composerHeight={composer.height}>
        <DropZone draft={message.files} disabled={state.busy}>
          <ChatBlurTarget>
            <ScrollView
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              keyboardShouldPersistTaps="handled"
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustContentInsets={false}
              scrollIndicatorInsets={insets}
              contentContainerStyle={{
                flexGrow: 1,
                justifyContent: "flex-end",
                paddingTop: insets.top + 16,
                paddingBottom: insets.bottom + composer.reserve + 8,
                paddingLeft: insets.left + 16,
                paddingRight: insets.right + 16,
              }}
            >
              <Pressable
                accessible={false}
                focusable={false}
                style={{ flex: 1, minHeight: 24 }}
                onPress={dismissKeyboard}
              />
              {!locked && <NewThreadTasks state={state} empty={empty} />}
              {origin.discovery && !state.blocker && !locked && (
                <DiscoveryHint
                  stage={2}
                  text="Review the draft and permissions. Tap Send to agent when you’re ready."
                />
              )}
              {!state.initialLoading && (
                <NewThreadHero
                  state={state}
                  writing={composer.motion.writing}
                  hidden={composer.focused || locked}
                  onOpenAgentOptions={(anchor) => setPicker({ kind: "agent", anchor })}
                  agentOptionsDisabled={state.workspaceDraft.branchSwitch.busy}
                />
              )}
            </ScrollView>
          </ChatBlurTarget>

          <FloatingComposer
            motion={composer.motion}
            onLayout={composer.measure}
            onAccessoryLayout={composer.measureAccessory}
            onExpand={idle}
            shortcuts={
              <ComposerKeyboardTriggers
                message={message}
                roles={Boolean(state.role.scope)}
                shell
                idle
                disabled={locked}
              />
            }
            overlay={
              <MentionSuggestions
                scope={state.mentionScope}
                trigger={composer.focused && !isShell && !locked ? message.trigger : undefined}
                roles={state.role.scope}
                onPick={(option) => message.pickMention(option.mention)}
              />
            }
            accessory={
              <>
                {!locked && !empty && !isShell && !message.trigger && <DraftActionsLane state={state} />}
                <NewThreadNotices state={state} />
              </>
            }
          >
            <SkeletonScope loading={state.initialLoading}>
              <NewThreadDock
                state={state}
                onPick={setPicker}
                onCreate={(voice) => void state.create(composer.fold, voice)}
              />
            </SkeletonScope>
          </FloatingComposer>
        </DropZone>
      </ChatKeyboard>

      {picker && (
        <NewThreadSheets
          state={state}
          picker={picker}
          close={() => setPicker({ ...picker, kind: null })}
          advisorDisabled={advisorDisabled}
        />
      )}
    </ChatScreenFrame>
  );
}

function NewThreadHeader({
  project,
  loading,
  disabled,
  onPickProject,
}: {
  project: ui.Project | undefined;
  loading: boolean;
  disabled: boolean;
  onPickProject: (anchor: PickerAnchor) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const glass = useChatHeaderGlass();
  const anchor = usePickerAnchor();

  return (
    <ChatHeaderFrame backLabel="Back to threads">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          loading ? "Loading projects…" : project ? `Choose project, ${project.name}` : "Choose a project"
        }
        accessibilityState={{ disabled, busy: loading }}
        disabled={disabled}
        hitSlop={4}
        ref={anchor}
        onPress={() => onPickProject(anchor)}
        style={({ pressed }) => [headerStyles.capsule, glass, pressed && { backgroundColor: c.inset }]}
      >
        {loading ? (
          <Skeleton style={{ width: 92, height: 16 }} />
        ) : (
          <>
            {project ? <ProjectMark project={project} /> : <Icon name="folder-open" size={16} color={c.muted} />}
            <Text numberOfLines={1} style={[type.chrome, { color: c.text, flexShrink: 1 }]}>
              {project?.name ?? "Choose a project"}
            </Text>
            <Icon name="chevron-down" size={14} color={c.faint} />
          </>
        )}
      </Pressable>
    </ChatHeaderFrame>
  );
}

function NewThreadNotices({ state }: { state: State }) {
  const { blocker, error, message } = state;
  const feedback = state.workspaceDraft.branchSwitch.feedback;
  const guide = useGuide();

  return (
    <>
      {feedback && (
        <View>
          <Notice error={feedback.error}>{feedback.message}</Notice>
          {feedback.detail ? <FailureDetails detail={feedback.detail} /> : null}
        </View>
      )}
      {!state.initialLoading && blocker && blocker !== message.files.blocker ? (
        guide.active ? (
          <DiscoveryHint stage={2} text={blocker} />
        ) : (
          <Notice>{blocker}</Notice>
        )
      ) : null}
      {!state.sendBlocked && state.role.problem ? <Notice>{state.role.problem}</Notice> : null}
      {error ? <Notice error>{error}</Notice> : null}
      {message.persistent ? (
        <>
          <PendingDraft draft={message.persistent} />
          <DraftMoveNotice draft={message.persistent} />
        </>
      ) : null}
    </>
  );
}

const headerStyles = StyleSheet.create({
  capsule: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    maxWidth: "100%",
    paddingLeft: 10,
    paddingRight: 12,
    gap: 6,
    borderRadius: 24,
    overflow: "hidden",
  },
});
